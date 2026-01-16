const socket = io();

let ROOM = null;
let YOU = { id: null, host: false };

const lobbyCard = document.getElementById("lobbyCard");
const gameCard  = document.getElementById("gameCard");

const roomPill = document.getElementById("roomPill");
const roomCodeText = document.getElementById("roomCodeText");
const copyRoomBtn = document.getElementById("copyRoomBtn");

const createBtn = document.getElementById("createBtn");
const joinBtn   = document.getElementById("joinBtn");

const nameCreate = document.getElementById("nameCreate");
const nameJoin   = document.getElementById("nameJoin");
const roomJoin   = document.getElementById("roomJoin");

const startBtn = document.getElementById("startBtn");
const endBtn   = document.getElementById("endBtn");

const statusBadge = document.getElementById("statusBadge");
const levelText = document.getElementById("levelText");
const themeText = document.getElementById("themeText");
const emojiText = document.getElementById("emojiText");
const maskText  = document.getElementById("maskText");
const turnText  = document.getElementById("turnText");
const playersList = document.getElementById("playersList");

const guessInput = document.getElementById("guessInput");
const guessBtn   = document.getElementById("guessBtn");
const logBox     = document.getElementById("logBox");
const toasts     = document.getElementById("toasts");

function toast(type, text){
  const div = document.createElement("div");
  div.className = `toast ${type || "info"}`;
  div.textContent = text;
  toasts.appendChild(div);
  setTimeout(()=> {
    div.style.opacity = "0";
    div.style.transform = "translateY(6px)";
  }, 2400);
  setTimeout(()=> div.remove(), 3200);
}

function setScreen(isGame){
  lobbyCard.hidden = isGame;
  gameCard.hidden  = !isGame;
}

function setRoomPill(code){
  roomPill.hidden = !code;
  roomCodeText.textContent = code || "—";
}

function renderRoom(snap){
  statusBadge.textContent = snap.status.toUpperCase();
  levelText.textContent = snap.round?.level ?? "—";
  themeText.textContent = snap.round?.theme ? `تصنيف: ${snap.round.theme}` : "—";
  emojiText.textContent = snap.round?.emojis ?? "—";
  maskText.textContent  = snap.round?.revealedMask ?? "—";

  const myId = socket.id;
  const turnId = snap.turnPlayerId;
  const myTurn = myId && turnId && myId === turnId;

  turnText.textContent =
    snap.status !== "playing"
      ? (snap.status === "waiting" ? "بانتظار اللاعب الثاني... 👥" : "اللعبة انتهت ✅")
      : (myTurn ? "دورك الآن ✅ خمن الكلمة كاملة" : "دور صديقك الآن... ⏳");

  // الأزرار
  const iAmHost = snap.hostId === myId;
  startBtn.hidden = !(iAmHost && snap.status === "waiting");
  endBtn.hidden   = !(iAmHost && snap.status !== "waiting");

  // خانة التخمين
  guessInput.disabled = !(snap.status === "playing" && myTurn);
  guessBtn.disabled   = !(snap.status === "playing" && myTurn);

  // اللاعبين
  playersList.innerHTML = "";
  snap.players.forEach((p) => {
    const row = document.createElement("div");
    row.className = "playerRow" + (p.id === turnId ? " active" : "");
    row.innerHTML = `
      <div class="who">
        <span class="star"></span>
        <div>
          <div style="font-weight:800">${escapeHtml(p.name)} ${p.id === snap.hostId ? "👑" : ""}</div>
          <div class="muted" style="font-size:12px">${p.id === turnId ? "الدور الحالي" : "—"}</div>
        </div>
      </div>
      <div class="score">${p.score}</div>
    `;
    playersList.appendChild(row);
  });

  // سجل التخمينات
  logBox.innerHTML = "";
  (snap.round?.guesses || []).slice().reverse().forEach((g) => {
    const it = document.createElement("div");
    it.className = "logItem " + (g.ok ? "ok" : "bad");
    it.innerHTML = `
      <div><b>${escapeHtml(g.by)}</b> : ${escapeHtml(g.text)}</div>
      <div class="muted">${g.ok ? "✔" : "✖"}</div>
    `;
    logBox.appendChild(it);
  });
}

function escapeHtml(s){
  return String(s || "")
    .replaceAll("&","&amp;")
    .replaceAll("<","&lt;")
    .replaceAll(">","&gt;")
    .replaceAll('"',"&quot;")
    .replaceAll("'","&#039;");
}

createBtn.addEventListener("click", () => {
  const name = nameCreate.value.trim() || "Player";
  socket.emit("room:create", { name });
});

joinBtn.addEventListener("click", () => {
  const name = nameJoin.value.trim() || "Player";
  const roomCode = roomJoin.value.trim().toUpperCase();
  if (!roomCode) return toast("error", "اكتب كود الغرفة أولاً.");
  socket.emit("room:join", { roomCode, name });
});

copyRoomBtn.addEventListener("click", async () => {
  try{
    await navigator.clipboard.writeText(ROOM);
    toast("success", "تم نسخ كود الغرفة ✅");
  }catch{
    toast("error", "لم أستطع النسخ. انسخ يدويًا.");
  }
});

startBtn.addEventListener("click", () => {
  socket.emit("game:start", { roomCode: ROOM });
});

endBtn.addEventListener("click", () => {
  socket.emit("game:end", { roomCode: ROOM });
});

function sendGuess(){
  const guess = guessInput.value.trim();
  if (!guess) return;
  socket.emit("game:guess", { roomCode: ROOM, guess });
  guessInput.value = "";
}

guessBtn.addEventListener("click", sendGuess);
guessInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendGuess();
});

socket.on("room:joined", ({ roomCode }) => {
  ROOM = roomCode;
  setScreen(true);
  setRoomPill(roomCode);
  toast("success", `دخلت الغرفة: ${roomCode}`);
});

socket.on("room:update", (snap) => {
  if (!ROOM) return;
  renderRoom(snap);
});

socket.on("room:error", ({ message }) => {
  toast("error", message || "حدث خطأ.");
});

socket.on("toast", ({ type, text }) => {
  toast(type || "info", text || "");
});
