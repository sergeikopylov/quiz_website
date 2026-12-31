const socket = io();

let myName = null;
let myRole = null; // "admin" | "table" | "player"
let gameState = null;
let tableView = "board"; // "board" | "scoreboard"
let loadedAudioQuestionId = null;
let lastQuestionPhase = null;

function esc(str) {
  if (str === null || str === undefined) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function showScreen(id) {
  document.querySelectorAll(".screen").forEach((el) => el.classList.remove("active"));
  document.getElementById(id).classList.add("active");
}

// ==================== LOGIN & SESSION ====================
const loginForm = document.getElementById("login-form");
const nameInput = document.getElementById("name-input");
const loginError = document.getElementById("login-error");

loginForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = nameInput.value.trim();
  if (!name) return;
  loginError.textContent = "";
  socket.emit("join", { name });
});

document.querySelectorAll(".logout-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    sessionStorage.removeItem("quiz_name");
    myName = null;
    myRole = null;
    nameInput.value = "";
    showScreen("login-screen");
  });
});

// Auto-rejoin on page refresh or socket reconnect
socket.on("connect", () => {
  const saved = sessionStorage.getItem("quiz_name");
  if (saved) {
    socket.emit("join", { name: saved });
  }
});

socket.on("joined", (data) => {
  myName = data.name;
  myRole = data.role;
  sessionStorage.setItem("quiz_name", myName);

  if (myRole === "admin") {
    showScreen("admin-screen");
  } else if (myRole === "table") {
    showScreen("table-screen");
  } else {
    showScreen("player-screen");
  }
});

socket.on("error_msg", (data) => {
  if (!myRole) {
    loginError.textContent = data.message;
  } else if (myRole === "admin") {
    const alertBox = document.getElementById("admin-alert");
    alertBox.textContent = data.message;
    alertBox.classList.remove("hidden");
    setTimeout(() => alertBox.classList.add("hidden"), 4000);
  }
});

socket.on("state_update", (state) => {
  gameState = state;
  if (myRole === "table") renderTable(state);
  else if (myRole === "player") renderPlayer(state);
  else if (myRole === "admin") renderAdmin(state);
});

// ==================== TABLE (LAPTOP) ====================
const btnViewBoard = document.getElementById("btn-view-board");
const btnViewScores = document.getElementById("btn-view-scores");
const btnTableCloseQ = document.getElementById("btn-table-close-q");

btnViewBoard.addEventListener("click", () => {
  tableView = "board";
  if (gameState) renderTable(gameState);
});

btnViewScores.addEventListener("click", () => {
  tableView = "scoreboard";
  if (gameState) renderTable(gameState);
});

btnTableCloseQ.addEventListener("click", () => {
  socket.emit("close_question");
});

function renderScoreboardRows(players, activeNames, turnOwner, status) {
  const sorted = [...players].sort((a, b) => b.score - a.score);
  if (sorted.length === 0) {
    return `<p class="muted" style="text-align:center;">Пока нет участников</p>`;
  }
  const topScore = sorted[0].score;
  return sorted
    .map((p, idx) => {
      const isTurn = p.name === turnOwner && (status === "playing" || status === "super_game");
      const isLeader = p.score === topScore && topScore > 0;
      const finalistTag =
        status === "super_game" && activeNames.includes(p.name)
          ? ` <span class="badge badge-gold">Финалист</span>`
          : "";
      const turnTag = isTurn ? ` <span class="badge badge-green">Ход</span>` : "";
      return `
        <div class="score-row ${isTurn ? "current-turn" : ""} ${isLeader ? "leader" : ""}">
          <span class="score-rank">#${idx + 1}</span>
          <span class="score-name">${esc(p.name)}${finalistTag}${turnTag}</span>
          <span class="score-val">${p.score}</span>
        </div>
      `;
    })
    .join("");
}

function renderTable(state) {
  const badge = document.getElementById("table-round-badge");
  const progress = document.getElementById("table-progress");
  const turnBanner = document.getElementById("table-turn-banner");

  const lobbyEl = document.getElementById("table-lobby");
  const boardWrap = document.getElementById("table-board-wrap");
  const scoreWrap = document.getElementById("table-scoreboard-wrap");
  const gameoverEl = document.getElementById("table-gameover");

  btnViewBoard.classList.toggle("active", tableView === "board");
  btnViewScores.classList.toggle("active", tableView === "scoreboard");

  if (state.status === "lobby") {
    badge.className = "badge badge-blue";
    badge.textContent = "Ожидание";
    progress.textContent = `Игроков: ${state.players.length}`;
    turnBanner.textContent = "Подключайтесь с телефонов!";
  } else if (state.status === "playing") {
    badge.className = "badge badge-blue";
    badge.textContent = "Основная игра";
    progress.textContent = `Вопрос ${Math.min(state.round_questions_played + (state.current_question ? 1 : 0), state.round_question_limit)} из ${state.round_question_limit}`;
    turnBanner.textContent = state.turn_owner ? `Ход игрока: ${state.turn_owner}` : "";
  } else if (state.status === "super_game") {
    badge.className = "badge badge-gold";
    badge.textContent = `Супер-игра ${state.super_game_round > 1 ? "#" + state.super_game_round : ""}`;
    progress.textContent = `Вопрос ${Math.min(state.round_questions_played + (state.current_question ? 1 : 0), state.round_question_limit)} из ${state.round_question_limit}`;
    turnBanner.textContent = state.turn_owner ? `Супер-игра • Ход: ${state.turn_owner}` : "";
  } else if (state.status === "game_over") {
    badge.className = "badge badge-green";
    badge.textContent = "Игра окончена";
    progress.textContent = "";
    turnBanner.textContent = state.is_draw ? "Ничья!" : "Поздравляем победителя!";
  }

  lobbyEl.classList.add("hidden");
  boardWrap.classList.add("hidden");
  scoreWrap.classList.add("hidden");
  gameoverEl.classList.add("hidden");

  if (tableView === "scoreboard" && state.status !== "game_over") {
    scoreWrap.classList.remove("hidden");
    document.getElementById("table-scoreboard-list").innerHTML = renderScoreboardRows(
      state.players,
      state.active_player_names,
      state.turn_owner,
      state.status
    );
  } else if (state.status === "lobby") {
    lobbyEl.classList.remove("hidden");
    const chips = document.getElementById("table-lobby-players");
    chips.innerHTML =
      state.players.length === 0
        ? `<span class="muted">Пока никто не вошёл</span>`
        : state.players.map((p, i) => `<div class="lobby-chip">${i + 1}. ${esc(p.name)}</div>`).join("");
  } else if (state.status === "game_over") {
    gameoverEl.classList.remove("hidden");
    const titleEl = document.getElementById("gameover-title");
    const winnersEl = document.getElementById("gameover-winners");
    if (state.is_draw) {
      titleEl.textContent = "🤝 Ничья!";
      winnersEl.textContent = state.winners.join(", ");
    } else {
      titleEl.textContent = "🏆 Победитель!";
      winnersEl.textContent = state.winners[0] || "—";
    }
    document.getElementById("gameover-scores").innerHTML = renderScoreboardRows(
      state.players,
      state.active_player_names,
      null,
      state.status
    );
  } else {
    boardWrap.classList.remove("hidden");
    renderBoardGrid(state);
  }

  renderTableModal(state);
}

function renderBoardGrid(state) {
  const board = document.getElementById("quiz-board");
  const canClick = state.current_question === null;

  board.innerHTML = state.themes
    .map((theme, tIdx) => {
      const cells = theme.questions
        .map((q, qIdx) => {
          const usedClass = q.used ? "used" : "";
          const disabledClass = !canClick || q.used ? "disabled" : "";
          return `
            <button
              class="board-q-cell ${usedClass} ${disabledClass}"
              data-theme="${tIdx}"
              data-q="${qIdx}"
              ${q.used || !canClick ? "disabled" : ""}
            >
              ${q.used ? "" : q.points}
            </button>
          `;
        })
        .join("");
      return `
        <div class="board-row">
          <div class="board-theme-cell">${esc(theme.name)}</div>
          ${cells}
        </div>
      `;
    })
    .join("");

  board.querySelectorAll(".board-q-cell:not(.used)").forEach((cell) => {
    cell.addEventListener("click", () => {
      socket.emit("select_question", {
        theme_idx: parseInt(cell.dataset.theme, 10),
        q_idx: parseInt(cell.dataset.q, 10),
      });
    });
  });
}

function renderTableModal(state) {
  const modal = document.getElementById("question-modal");
  const audioWrap = document.getElementById("modal-audio-wrap");
  const audioEl = document.getElementById("table-audio");
  const cq = state.current_question;

  if (!cq) {
    modal.classList.add("hidden");
    if (loadedAudioQuestionId !== null) {
      audioEl.pause();
      audioEl.removeAttribute("src");
      audioEl.load();
      loadedAudioQuestionId = null;
    }
    lastQuestionPhase = null;
    return;
  }

  modal.classList.remove("hidden");
  document.getElementById("modal-theme").textContent = cq.theme_name;
  document.getElementById("modal-points").textContent = `${cq.points} очк.`;
  document.getElementById("modal-question-text").textContent = cq.question;

  if (cq.audio) {
    audioWrap.classList.remove("hidden");
    if (loadedAudioQuestionId !== cq.id) {
      audioEl.src = `/static/audio/${encodeURIComponent(cq.audio)}`;
      audioEl.load();
      loadedAudioQuestionId = cq.id;
    }
    if (
      (lastQuestionPhase === "steal_open" && cq.phase === "answering") ||
      (lastQuestionPhase !== "revealed" && cq.phase === "revealed")
    ) {
      audioEl.pause();
    }
  } else {
    audioWrap.classList.add("hidden");
    if (loadedAudioQuestionId !== null) {
      audioEl.pause();
      loadedAudioQuestionId = null;
    }
  }

  const statusBar = document.getElementById("modal-status-bar");
  const answerBox = document.getElementById("modal-answer-box");
  const footer = document.getElementById("modal-footer");

  if (cq.phase === "answering") {
    const isSteal = cq.current_answerer !== cq.turn_owner;
    statusBar.className = "modal-status-bar status-answering";
    statusBar.textContent = isSteal
      ? `⚡ Перехват! Отвечает: ${cq.current_answerer}`
      : `Отвечает: ${cq.current_answerer}`;
    answerBox.classList.add("hidden");
    footer.classList.add("hidden");
  } else if (cq.phase === "steal_open") {
    statusBar.className = "modal-status-bar status-steal";
    const prefix = cq.last_wrong_player ? `Неправильно (${cq.last_wrong_player})! ` : "";
    statusBar.textContent = `${prefix}Право перехвата — жмите кнопку на телефоне!`;
    answerBox.classList.add("hidden");
    footer.classList.add("hidden");
  } else if (cq.phase === "revealed") {
    if (cq.result === "correct") {
      statusBar.className = "modal-status-bar status-correct";
      statusBar.textContent = `✅ Правильно! +${cq.points} очк. — ${cq.winner_name}`;
    } else {
      statusBar.className = "modal-status-bar status-nobody";
      statusBar.textContent = "Никто не ответил на этот вопрос";
    }
    document.getElementById("modal-answer-text").textContent = cq.answer || "";
    answerBox.classList.remove("hidden");
    footer.classList.remove("hidden");
  }

  lastQuestionPhase = cq.phase;
}

// ==================== PLAYER (PHONE - RUSSIAN) ====================
const buzzBtn = document.getElementById("buzz-btn");
buzzBtn.addEventListener("click", () => {
  if (!myName) return;
  socket.emit("player_buzz", { name: myName });
});

function renderPlayer(state) {
  const me = state.players.find((p) => p.name === myName);
  if (!me) {
    sessionStorage.removeItem("quiz_name");
    myName = null;
    myRole = null;
    loginError.textContent = "Вы были удалены ведущим. Введите имя снова, если хотите вернуться.";
    showScreen("login-screen");
    return;
  }

  document.getElementById("player-name-display").textContent = me.name;
  document.getElementById("player-score-display").textContent = `${me.score} очк.`;

  const roundInfo = document.getElementById("player-round-info");
  const statusCard = document.getElementById("player-status-card");
  const extraBox = document.getElementById("player-extra-box");

  buzzBtn.classList.add("hidden");
  extraBox.classList.add("hidden");
  statusCard.className = "player-status-card";

  const isActive = state.active_player_names.includes(myName);

  if (state.status === "lobby") {
    roundInfo.textContent = `Участников в игре: ${state.players.length}`;
    statusCard.innerHTML = `
      <div class="player-status-title">Вы в игре!</div>
      <div class="player-status-sub">Ожидание начала квиза...</div>
    `;
    return;
  }

  if (state.status === "game_over") {
    roundInfo.textContent = "Игра окончена";
    const iWon = state.winners.includes(myName);
    if (iWon) statusCard.classList.add("highlight-win");
    statusCard.innerHTML = state.is_draw
      ? `<div class="player-status-title">🤝 Ничья!</div>
         <div class="player-status-sub">Лидеры: ${esc(state.winners.join(", "))}</div>`
      : `<div class="player-status-title">${iWon ? "🏆 Вы победили!" : "🏆 Победитель: " + esc(state.winners[0])}</div>
         <div class="player-status-sub">Ваш итоговый счёт: ${me.score} очк.</div>`;
    return;
  }

  const modeLabel =
    state.status === "super_game"
      ? `Супер-игра • Вопрос ${Math.min(state.round_questions_played + (state.current_question ? 1 : 0), state.round_question_limit)} из ${state.round_question_limit}`
      : `Вопрос ${Math.min(state.round_questions_played + (state.current_question ? 1 : 0), state.round_question_limit)} из ${state.round_question_limit}`;
  roundInfo.textContent = modeLabel;

  if (state.status === "super_game" && !isActive) {
    statusCard.innerHTML = `
      <div class="player-status-title">🔥 Идёт супер-игра!</div>
      <div class="player-status-sub">Финалисты: ${esc(state.active_player_names.join(", "))}</div>
    `;
    return;
  }

  const cq = state.current_question;

  if (!cq) {
    if (state.turn_owner === myName) {
      statusCard.classList.add("highlight-turn");
      statusCard.innerHTML = `
        <div class="player-status-title">⭐ ВАШ ХОД!</div>
        <div class="player-status-sub">Назовите вслух тему и стоимость вопроса</div>
      `;
    } else {
      statusCard.innerHTML = `
        <div class="player-status-title">Ход игрока: ${esc(state.turn_owner)}</div>
        <div class="player-status-sub">Ожидание выбора вопроса...</div>
      `;
    }
    return;
  }

  if (cq.phase === "answering") {
    if (cq.current_answerer === myName) {
      statusCard.classList.add("highlight-win");
      const isSteal = cq.current_answerer !== cq.turn_owner;
      statusCard.innerHTML = `
        <div class="player-status-title">${isSteal ? "⚡ ВЫ ПЕРВЫЙ! ОТВЕЧАЙТЕ!" : "🎤 Ваш ответ!"}</div>
        <div class="player-status-sub">${esc(cq.theme_name)} • ${cq.points} очк.</div>
      `;
    } else {
      statusCard.innerHTML = `
        <div class="player-status-title">Отвечает: ${esc(cq.current_answerer)}</div>
        <div class="player-status-sub">${esc(cq.theme_name)} • ${cq.points} очк.</div>
      `;
    }
  } else if (cq.phase === "steal_open") {
    const alreadyTried = cq.attempted_players.includes(myName);
    if (alreadyTried) {
      statusCard.innerHTML = `
        <div class="player-status-title">Перехват вопроса</div>
        <div class="player-status-sub">Вы уже отвечали на этот вопрос. Ожидание других игроков...</div>
      `;
    } else {
      statusCard.classList.add("highlight-turn");
      statusCard.innerHTML = `
        <div class="player-status-title">⚡ Право перехвата!</div>
        <div class="player-status-sub">${esc(cq.theme_name)} • ${cq.points} очк.</div>
      `;
      buzzBtn.classList.remove("hidden");
    }
  } else if (cq.phase === "revealed") {
    if (cq.result === "correct") {
      if (cq.winner_name === myName) statusCard.classList.add("highlight-win");
      statusCard.innerHTML = `
        <div class="player-status-title">✅ Правильно!</div>
        <div class="player-status-sub">+${cq.points} очк. получает ${esc(cq.winner_name)}</div>
      `;
    } else {
      statusCard.innerHTML = `
        <div class="player-status-title">Никто не ответил</div>
        <div class="player-status-sub">${esc(cq.theme_name)} • ${cq.points} очк.</div>
      `;
    }
    extraBox.classList.remove("hidden");
    extraBox.innerHTML = `<span class="muted">Ответ:</span> <strong>${esc(cq.answer)}</strong>`;
  }
}

// ==================== ADMIN (SERGEI - IPAD) ====================
document.getElementById("btn-start-game").addEventListener("click", () => {
  socket.emit("admin_start_game");
});

document.getElementById("btn-restart-keep").addEventListener("click", () => {
  if (confirm("Restart the game from the beginning? (Players stay, scores reset to 0)")) {
    socket.emit("admin_reset_game", { keep_players: true });
  }
});

document.getElementById("btn-reset-all").addEventListener("click", () => {
  if (confirm("Full reset? This clears ALL players and scores.")) {
    socket.emit("admin_reset_game", { keep_players: false });
  }
});

const adminAddPlayerForm = document.getElementById("admin-add-player-form");
const adminNewPlayerInput = document.getElementById("admin-new-player-name");

adminAddPlayerForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const name = adminNewPlayerInput.value.trim();
  if (!name) return;
  socket.emit("admin_add_player", { name });
  adminNewPlayerInput.value = "";
});

function renderAdmin(state) {
  const badge = document.getElementById("admin-status-badge");
  const progress = document.getElementById("admin-progress");
  const startBtn = document.getElementById("btn-start-game");

  startBtn.classList.toggle("hidden", state.status !== "lobby");

  if (state.status === "lobby") {
    const n = state.players.length;
    const previewLimit = n > 0 ? Math.floor(state.total_questions / n) * n : 0;
    badge.className = "badge badge-blue";
    badge.textContent = "Lobby";
    progress.textContent =
      n > 0
        ? `Players: ${n} • Will play ${previewLimit} / ${state.total_questions} questions`
        : `Waiting for players (${state.total_questions} questions loaded)`;
  } else if (state.status === "playing") {
    badge.className = "badge badge-green";
    badge.textContent = "Main Game";
    progress.textContent = `Played: ${state.round_questions_played} / ${state.round_question_limit} (Left on board: ${state.remaining_questions})`;
  } else if (state.status === "super_game") {
    badge.className = "badge badge-gold";
    badge.textContent = `Super Game #${state.super_game_round}`;
    progress.textContent = `Played: ${state.round_questions_played} / ${state.round_question_limit} (Left on board: ${state.remaining_questions})`;
  } else if (state.status === "game_over") {
    badge.className = "badge badge-gold";
    badge.textContent = state.is_draw ? "Draw" : "Game Over";
    progress.textContent = state.is_draw
      ? `Tied winners: ${state.winners.join(", ")}`
      : `Winner: ${state.winners[0] || "—"}`;
  }

  renderAdminQuestionArea(state);
  renderAdminPlayersList(state);
}

function renderAdminQuestionArea(state) {
  const area = document.getElementById("admin-question-area");
  const cq = state.current_question;

  if (state.status === "lobby") {
    area.innerHTML = `<p class="muted">Have all players enter their names on their phones, open <strong>Table</strong> on the laptop, then press <strong>Start Game</strong>.</p>`;
    return;
  }

  if (state.status === "game_over") {
    area.innerHTML = `
      <div class="admin-q-box">
        <div class="admin-q-meta">
          <span>${state.is_draw ? "🤝 DRAW" : "🏆 WINNER"}</span>
        </div>
        <div class="admin-q-text"><strong>${esc(state.winners.join(", "))}</strong></div>
        <p class="muted">Use Restart or Full Reset above to play again.</p>
      </div>
    `;
    return;
  }

  if (!cq) {
    area.innerHTML = `
      <div class="admin-q-box">
        <div class="admin-q-meta"><span>Waiting for Table selection...</span></div>
        <div class="admin-q-text">Current turn: <strong>${esc(state.turn_owner || "—")}</strong></div>
        <p class="muted">Player chooses a theme & points verbally; click the cell on Table.</p>
      </div>
    `;
    return;
  }

  const remainingEligible = state.active_player_names.filter(
    (n) => !cq.attempted_players.includes(n)
  );

  let statusLine = "";
  if (cq.phase === "answering") {
    statusLine = `Answering now: <strong>${esc(cq.current_answerer)}</strong> (Turn owner: ${esc(cq.turn_owner)})`;
  } else if (cq.phase === "steal_open") {
    statusLine =
      remainingEligible.length > 0
        ? `⚡ <strong>Buzzer OPEN</strong> — waiting for steal (${remainingEligible.length} eligible)`
        : `⚠️ All eligible players already missed. Press <strong>Nobody Knows</strong>.`;
  } else if (cq.phase === "revealed") {
    statusLine =
      cq.result === "correct"
        ? `✅ Answered correctly by <strong>${esc(cq.winner_name)}</strong> (+${cq.points})`
        : `⏭️ Nobody answered`;
  }

  const audioNote = cq.audio
    ? `<div class="muted">🎵 Audio file: <code>static/audio/${esc(cq.audio)}</code></div>`
    : "";

  let buttonsHtml = "";
  if (cq.phase === "answering") {
    buttonsHtml = `
      <div class="admin-judge-grid">
        <button id="adm-correct" class="btn btn-green">✅ Correct (+${cq.points})</button>
        <button id="adm-incorrect" class="btn btn-red">❌ Incorrect (Open Buzzer)</button>
        <button id="adm-nobody" class="btn btn-amber">⏭️ Nobody Knows</button>
        <button id="adm-reopen" class="btn btn-ghost">🔓 Unlock / Re-open Buzzer</button>
        <button id="adm-cancel" class="btn btn-red-outline admin-judge-full">↩ Cancel (Wrong Cell Clicked)</button>
      </div>
    `;
  } else if (cq.phase === "steal_open") {
    buttonsHtml = `
      <div class="admin-judge-grid">
        <button id="adm-nobody" class="btn btn-amber admin-judge-full">⏭️ Nobody Knows (Show Answer)</button>
        <button id="adm-cancel" class="btn btn-red-outline admin-judge-full">↩ Cancel (Wrong Cell Clicked)</button>
      </div>
    `;
  } else if (cq.phase === "revealed") {
    buttonsHtml = `
      <div class="admin-judge-grid">
        <button id="adm-close" class="btn btn-gold admin-judge-full">➡ Close Question & Next Turn</button>
      </div>
    `;
  }

  area.innerHTML = `
    <div class="admin-q-box">
      <div class="admin-q-meta">
        <span>${esc(cq.theme_name)}</span>
        <span>${cq.points} pts</span>
      </div>
      <div class="admin-q-text">${esc(cq.question)}</div>
      ${audioNote}
      <div class="admin-answer-highlight">Answer: ${esc(cq.answer)}</div>
      <div>${statusLine}</div>
      ${cq.attempted_players.length ? `<div class="muted">Already missed: ${esc(cq.attempted_players.join(", "))}</div>` : ""}
      ${buttonsHtml}
    </div>
  `;

  const bind = (id, event) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener("click", () => socket.emit(event));
  };
  bind("adm-correct", "admin_mark_correct");
  bind("adm-incorrect", "admin_mark_incorrect");
  bind("adm-nobody", "admin_nobody_knows");
  bind("adm-reopen", "admin_reopen_buzzer");
  bind("adm-cancel", "admin_cancel_question");
  bind("adm-close", "close_question");
}

function renderAdminPlayersList(state) {
  const list = document.getElementById("admin-players-list");
  if (state.players.length === 0) {
    list.innerHTML = `<p class="muted">No players joined yet.</p>`;
    return;
  }

  const canSetTurn =
    (state.status === "playing" || state.status === "super_game") &&
    state.current_question === null;

  list.innerHTML = state.players
    .map((p, idx) => {
      const isActive =
        state.status === "lobby" || state.active_player_names.includes(p.name);
      const isTurn = p.name === state.turn_owner && (state.status === "playing" || state.status === "super_game");
      return `
        <div class="admin-player-row ${isTurn ? "is-turn" : ""} ${!isActive ? "not-active" : ""}" data-player="${esc(p.name)}">
          <div class="admin-player-info">
            <span class="admin-player-order">#${idx + 1}</span>
            <span class="admin-player-name">${esc(p.name)}</span>
            <span class="admin-player-score">${p.score}</span>
            ${isTurn ? `<span class="badge badge-gold">Turn</span>` : ""}
          </div>
          <div class="admin-player-controls">
            <button class="btn btn-ghost btn-sm act-minus">-100</button>
            <button class="btn btn-ghost btn-sm act-plus">+100</button>
            <button class="btn btn-blue btn-sm act-edit">Edit</button>
            ${
              canSetTurn && isActive && !isTurn
                ? `<button class="btn btn-amber btn-sm act-turn">Set Turn</button>`
                : ""
            }
            <button class="btn btn-red-outline btn-sm act-remove">✕</button>
          </div>
        </div>
      `;
    })
    .join("");

  list.querySelectorAll(".admin-player-row").forEach((row) => {
    const playerName = row.dataset.player;
    const playerObj = state.players.find((p) => p.name === playerName);

    row.querySelector(".act-minus").addEventListener("click", () => {
      socket.emit("admin_update_score", { name: playerName, delta: -100 });
    });
    row.querySelector(".act-plus").addEventListener("click", () => {
      socket.emit("admin_update_score", { name: playerName, delta: 100 });
    });
    row.querySelector(".act-edit").addEventListener("click", () => {
      const val = prompt(`Set exact score for ${playerName}:`, playerObj ? playerObj.score : 0);
      if (val !== null && val.trim() !== "" && !isNaN(Number(val))) {
        socket.emit("admin_update_score", { name: playerName, score: parseInt(val, 10) });
      }
    });
    const turnBtn = row.querySelector(".act-turn");
    if (turnBtn) {
      turnBtn.addEventListener("click", () => {
        socket.emit("admin_set_turn", { name: playerName });
      });
    }
    row.querySelector(".act-remove").addEventListener("click", () => {
      if (confirm(`Remove player "${playerName}"?`)) {
        socket.emit("admin_remove_player", { name: playerName });
      }
    });
  });
}
