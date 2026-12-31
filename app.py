import json
import os
from flask import Flask, render_template
from flask_socketio import SocketIO, emit, join_room

app = Flask(__name__)
app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY", "quiz-secret-key")
socketio = SocketIO(app, cors_allowed_origins="*")

QUESTIONS_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "questions.json")


def load_themes():
    with open(QUESTIONS_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    return data.get("themes", [])


def make_initial_state(keep_players=False, existing_players=None):
    players = []
    if keep_players and existing_players:
        players = [{"name": p["name"], "score": 0} for p in existing_players]
    return {
        "status": "lobby",            # lobby | playing | super_game | game_over
        "players": players,           # [{"name": str, "score": int}] in join order
        "active_player_names": [],    # all players in main game; tied leaders in super_game
        "turn_index": 0,              # index into active_player_names
        "themes": load_themes(),
        "used_questions": [],         # ["0-0", "1-3", ...]
        "round_questions_played": 0,
        "round_question_limit": 0,
        "super_game_round": 0,
        "current_question": None,
        "winners": [],
        "is_draw": False,
    }


state = make_initial_state()


def total_questions_count():
    return sum(len(t.get("questions", [])) for t in state["themes"])


def get_player(name):
    for p in state["players"]:
        if p["name"] == name:
            return p
    return None


def build_public_state(is_admin=False):
    themes_out = []
    for t_idx, theme in enumerate(state["themes"]):
        q_list = []
        for q_idx, q in enumerate(theme.get("questions", [])):
            q_id = f"{t_idx}-{q_idx}"
            q_list.append({
                "id": q_id,
                "points": q["points"],
                "used": q_id in state["used_questions"],
                "has_audio": bool(q.get("audio")),
            })
        themes_out.append({
            "name": theme["name"],
            "questions": q_list,
        })

    cq = None
    if state["current_question"] is not None:
        cq = dict(state["current_question"])
        if not is_admin and cq["phase"] != "revealed":
            cq["answer"] = None

    turn_owner = None
    if state["active_player_names"] and 0 <= state["turn_index"] < len(state["active_player_names"]):
        turn_owner = state["active_player_names"][state["turn_index"]]

    return {
        "status": state["status"],
        "players": state["players"],
        "active_player_names": state["active_player_names"],
        "turn_index": state["turn_index"],
        "turn_owner": turn_owner,
        "themes": themes_out,
        "total_questions": total_questions_count(),
        "remaining_questions": total_questions_count() - len(state["used_questions"]),
        "round_questions_played": state["round_questions_played"],
        "round_question_limit": state["round_question_limit"],
        "super_game_round": state["super_game_round"],
        "current_question": cq,
        "winners": state["winners"],
        "is_draw": state["is_draw"],
    }


def broadcast_state():
    socketio.emit("state_update", build_public_state(is_admin=True), to="admin")
    socketio.emit("state_update", build_public_state(is_admin=False), to="public")


def evaluate_round_end():
    active = state["active_player_names"]
    if not active:
        state["status"] = "game_over"
        state["winners"] = []
        state["is_draw"] = False
        return

    scores = {p["name"]: p["score"] for p in state["players"]}
    max_score = max(scores.get(name, 0) for name in active)
    leaders = [name for name in active if scores.get(name, 0) == max_score]

    if len(leaders) == 1:
        state["status"] = "game_over"
        state["winners"] = leaders
        state["is_draw"] = False
        return

    remaining = total_questions_count() - len(state["used_questions"])
    m = len(leaders)
    super_limit = (remaining // m) * m

    if super_limit == 0:
        state["status"] = "game_over"
        state["winners"] = leaders
        state["is_draw"] = True
    else:
        state["status"] = "super_game"
        state["super_game_round"] += 1
        state["active_player_names"] = leaders
        state["turn_index"] = 0
        state["round_questions_played"] = 0
        state["round_question_limit"] = super_limit


@app.route("/")
def index():
    return render_template("index.html")


@socketio.on("join")
def handle_join(data):
    name = (data.get("name") or "").strip()
    if not name:
        emit("error_msg", {"message": "Введите имя."})
        return

    if name == "Sergei":
        join_room("admin")
        emit("joined", {"name": name, "role": "admin"})
        emit("state_update", build_public_state(is_admin=True))
        return

    join_room("public")

    if name == "Table":
        emit("joined", {"name": name, "role": "table"})
        emit("state_update", build_public_state(is_admin=False))
        return

    if get_player(name) is None:
        state["players"].append({"name": name, "score": 0})
        if state["status"] == "playing":
            state["active_player_names"].append(name)

    emit("joined", {"name": name, "role": "player"})
    broadcast_state()


@socketio.on("admin_start_game")
def handle_start_game():
    if state["status"] != "lobby":
        return

    n = len(state["players"])
    if n == 0:
        emit("error_msg", {"message": "Wait for at least one player to join."})
        return

    total_q = total_questions_count()
    limit = (total_q // n) * n
    if limit == 0:
        emit("error_msg", {"message": f"Not enough questions ({total_q}) for {n} players."})
        return

    state["status"] = "playing"
    state["active_player_names"] = [p["name"] for p in state["players"]]
    state["turn_index"] = 0
    state["round_questions_played"] = 0
    state["round_question_limit"] = limit
    state["super_game_round"] = 0
    state["winners"] = []
    state["is_draw"] = False
    broadcast_state()


@socketio.on("select_question")
def handle_select_question(data):
    if state["status"] not in ("playing", "super_game"):
        return
    if state["current_question"] is not None:
        return

    theme_idx = data.get("theme_idx")
    q_idx = data.get("q_idx")
    if theme_idx is None or q_idx is None:
        return

    try:
        theme = state["themes"][theme_idx]
        q = theme["questions"][q_idx]
    except (IndexError, TypeError):
        return

    q_id = f"{theme_idx}-{q_idx}"
    if q_id in state["used_questions"]:
        return

    if not state["active_player_names"]:
        return

    turn_owner = state["active_player_names"][state["turn_index"]]

    state["current_question"] = {
        "id": q_id,
        "theme_idx": theme_idx,
        "q_idx": q_idx,
        "theme_name": theme["name"],
        "points": q["points"],
        "question": q["question"],
        "answer": q["answer"],
        "audio": q.get("audio"),
        "turn_owner": turn_owner,
        "current_answerer": turn_owner,
        "attempted_players": [],
        "phase": "answering",       # answering | steal_open | revealed
        "result": None,             # correct | nobody
        "winner_name": None,
        "last_wrong_player": None,
    }
    broadcast_state()


@socketio.on("admin_mark_correct")
def handle_mark_correct():
    cq = state["current_question"]
    if not cq or cq["phase"] != "answering" or not cq["current_answerer"]:
        return

    answerer = cq["current_answerer"]
    player = get_player(answerer)
    if player:
        player["score"] += cq["points"]

    if cq["id"] not in state["used_questions"]:
        state["used_questions"].append(cq["id"])

    cq["phase"] = "revealed"
    cq["result"] = "correct"
    cq["winner_name"] = answerer
    cq["current_answerer"] = None
    broadcast_state()


@socketio.on("admin_mark_incorrect")
def handle_mark_incorrect():
    cq = state["current_question"]
    if not cq or cq["phase"] != "answering" or not cq["current_answerer"]:
        return

    wrong_player = cq["current_answerer"]
    if wrong_player not in cq["attempted_players"]:
        cq["attempted_players"].append(wrong_player)

    cq["last_wrong_player"] = wrong_player
    cq["current_answerer"] = None
    cq["phase"] = "steal_open"
    broadcast_state()


@socketio.on("player_buzz")
def handle_player_buzz(data):
    cq = state["current_question"]
    if not cq or cq["phase"] != "steal_open":
        return

    name = (data.get("name") or "").strip()
    if name not in state["active_player_names"]:
        return
    if name in cq["attempted_players"]:
        return

    cq["current_answerer"] = name
    cq["phase"] = "answering"
    broadcast_state()


@socketio.on("admin_reopen_buzzer")
def handle_reopen_buzzer():
    cq = state["current_question"]
    if not cq or cq["phase"] != "answering":
        return

    cq["current_answerer"] = None
    cq["phase"] = "steal_open"
    broadcast_state()


@socketio.on("admin_nobody_knows")
def handle_nobody_knows():
    cq = state["current_question"]
    if not cq or cq["phase"] not in ("answering", "steal_open"):
        return

    if cq["id"] not in state["used_questions"]:
        state["used_questions"].append(cq["id"])

    cq["phase"] = "revealed"
    cq["result"] = "nobody"
    cq["winner_name"] = None
    cq["current_answerer"] = None
    broadcast_state()


@socketio.on("admin_cancel_question")
def handle_cancel_question():
    cq = state["current_question"]
    if not cq or cq["phase"] == "revealed":
        return

    state["current_question"] = None
    broadcast_state()


@socketio.on("close_question")
def handle_close_question():
    cq = state["current_question"]
    if not cq or cq["phase"] != "revealed":
        return

    state["current_question"] = None
    state["round_questions_played"] += 1

    if state["round_questions_played"] >= state["round_question_limit"]:
        evaluate_round_end()
    else:
        if state["active_player_names"]:
            state["turn_index"] = (state["turn_index"] + 1) % len(state["active_player_names"])

    broadcast_state()


@socketio.on("admin_update_score")
def handle_update_score(data):
    name = data.get("name")
    player = get_player(name)
    if not player:
        return

    if "delta" in data:
        try:
            player["score"] += int(data["delta"])
        except (ValueError, TypeError):
            return
    elif "score" in data:
        try:
            player["score"] = int(data["score"])
        except (ValueError, TypeError):
            return

    broadcast_state()


@socketio.on("admin_set_turn")
def handle_set_turn(data):
    name = data.get("name")
    if name not in state["active_player_names"]:
        return

    state["turn_index"] = state["active_player_names"].index(name)
    broadcast_state()

@socketio.on("admin_add_player")
def handle_add_player(data):
    name = (data.get("name") or "").strip()
    if not name:
        emit("error_msg", {"message": "Enter a player name."})
        return
    if name in ("Sergei", "Table"):
        emit("error_msg", {"message": f'"{name}" is a reserved role name.'})
        return
    if get_player(name) is not None:
        emit("error_msg", {"message": f'Player "{name}" already exists.'})
        return

    state["players"].append({"name": name, "score": 0})
    if state["status"] == "playing":
        state["active_player_names"].append(name)

    broadcast_state()

@socketio.on("admin_remove_player")
def handle_remove_player(data):
    name = data.get("name")
    state["players"] = [p for p in state["players"] if p["name"] != name]

    if name in state["active_player_names"]:
        idx = state["active_player_names"].index(name)
        state["active_player_names"].remove(name)
        if not state["active_player_names"]:
            state["turn_index"] = 0
        else:
            if idx < state["turn_index"]:
                state["turn_index"] -= 1
            elif state["turn_index"] >= len(state["active_player_names"]):
                state["turn_index"] = 0

    cq = state["current_question"]
    if cq and cq["current_answerer"] == name and cq["phase"] == "answering":
        cq["current_answerer"] = None
        cq["phase"] = "steal_open"

    broadcast_state()


@socketio.on("admin_reset_game")
def handle_reset_game(data):
    global state
    keep_players = bool(data.get("keep_players", True))
    state = make_initial_state(keep_players=keep_players, existing_players=state["players"])
    broadcast_state()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5001))
    socketio.run(app, debug=True, host="0.0.0.0", port=port)
