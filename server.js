import express from "express";
import http from "http";
import { Server } from "socket.io";
import { LEVELS } from "./words.js";

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static("public"));

const PORT = process.env.PORT || 3000;

/**
 * rooms = {
 *  ABCD: {
 *    players: [{id, name, score}],
 *    hostId,
 *    levelIndex,
 *    round: { word, emojis, theme, revealedMask, revealCount, guesses: [] },
 *    turn: 0, // index of player allowed to guess now
 *    status: "waiting" | "playing" | "ended"
 *  }
 * }
 */
const rooms = new Map();

function makeRoomCode() {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

function normalizeWord(w) {
  return String(w || "").trim();
}

// يكشف حروف تدريجيًا (من غير عشوائية مزعجة)
function revealNext(maskArr, word, count = 1) {
  const indexes = [];
  for (let i = 0; i < word.length; i++) {
    if (maskArr[i] === "•" && word[i] !== " ") indexes.push(i);
  }
  for (let k = 0; k < count && indexes.length; k++) {
    const idx = indexes.shift(); // تدريجي
    maskArr[idx] = word[idx];
  }
  return maskArr;
}

function makeRound(levelIndex) {
  const item = LEVELS[levelIndex % LEVELS.length];
  const word = normalizeWord(item.word);
  const mask = Array.from(word).map((ch) => (ch === " " ? " " : "•"));
  // اكشف حرف واحد بالبداية
  revealNext(mask, word, 1);
  return {
    level: item.level,
    word,
    emojis: item.emojis,
    theme: item.theme,
    revealedMask: mask.join(""),
    revealCount: 1,
    guesses: [],
    startedAt: Date.now(),
  };
}

function roomSnapshot(room) {
  return {
    status: room.status,
    roomCode: room.roomCode,
    players: room.players.map((p) => ({ name: p.name, score: p.score, id: p.id })),
    hostId: room.hostId,
    levelIndex: room.levelIndex,
    turnPlayerId: room.players[room.turn]?.id,
    round: room.round
      ? {
          level: room.round.level,
          emojis: room.round.emojis,
          theme: room.round.theme,
          revealedMask: room.round.revealedMask,
          guesses: room.round.guesses.slice(-8),
        }
      : null,
  };
}

function broadcastRoom(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;
  io.to(roomCode).emit("room:update", roomSnapshot(room));
}

function startGame(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;

  room.status = "playing";
  room.round = makeRound(room.levelIndex);
  room.turn = 0; // يبدأ اللاعب الأول
  broadcastRoom(roomCode);
  io.to(roomCode).emit("toast", { type: "info", text: "بدأت الجولة! اللاعب الأول يبدأ التخمين." });
}

function nextLevel(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;
  room.levelIndex += 1;
  room.round = makeRound(room.levelIndex);
  // تبديل الدور كل مستوى
  room.turn = (room.turn + 1) % room.players.length;
  broadcastRoom(roomCode);
  io.to(roomCode).emit("toast", { type: "info", text: "مستوى جديد! تبدّل الدور." });
}

function endGame(roomCode) {
  const room = rooms.get(roomCode);
  if (!room) return;
  room.status = "ended";
  broadcastRoom(roomCode);
  io.to(roomCode).emit("toast", { type: "success", text: "انتهت اللعبة! 👑" });
}

io.on("connection", (socket) => {
  socket.on("room:create", ({ name }) => {
    const playerName = (name || "Player").slice(0, 18);

    let code = makeRoomCode();
    while (rooms.has(code)) code = makeRoomCode();

    const room = {
      roomCode: code,
      players: [{ id: socket.id, name: playerName, score: 0 }],
      hostId: socket.id,
      levelIndex: 0,
      round: null,
      turn: 0,
      status: "waiting",
    };

    rooms.set(code, room);
    socket.join(code);
    socket.emit("room:joined", { roomCode: code, youAreHost: true });
    broadcastRoom(code);
  });

  socket.on("room:join", ({ roomCode, name }) => {
    const code = String(roomCode || "").toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) {
      socket.emit("room:error", { message: "الغرفة غير موجودة." });
      return;
    }
    if (room.players.length >= 2) {
      socket.emit("room:error", { message: "الغرفة ممتلئة (شخصان فقط)." });
      return;
    }
    if (room.status !== "waiting") {
      socket.emit("room:error", { message: "اللعبة بدأت بالفعل." });
      return;
    }

    const playerName = (name || "Player").slice(0, 18);
    room.players.push({ id: socket.id, name: playerName, score: 0 });

    socket.join(code);
    socket.emit("room:joined", { roomCode: code, youAreHost: false });
    io.to(code).emit("toast", { type: "success", text: "دخل لاعب جديد! ✅" });
    broadcastRoom(code);
  });

  socket.on("game:start", ({ roomCode }) => {
    const code = String(roomCode || "").toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) return;
    if (socket.id !== room.hostId) {
      socket.emit("toast", { type: "error", text: "فقط المضيف يستطيع البدء." });
      return;
    }
    if (room.players.length < 2) {
      socket.emit("toast", { type: "error", text: "انتظر دخول صديقك أولاً." });
      return;
    }
    startGame(code);
  });

  socket.on("game:guess", ({ roomCode, guess }) => {
    const code = String(roomCode || "").toUpperCase().trim();
    const room = rooms.get(code);
    if (!room || room.status !== "playing" || !room.round) return;

    const turnId = room.players[room.turn]?.id;
    if (socket.id !== turnId) {
      socket.emit("toast", { type: "error", text: "ليس دورك الآن." });
      return;
    }

    const g = normalizeWord(guess).slice(0, 30);
    if (!g) return;

    const player = room.players.find((p) => p.id === socket.id);
    const correct = g === room.round.word;

    room.round.guesses.push({
      by: player?.name || "Player",
      text: g,
      ok: correct,
      t: Date.now(),
    });

    if (correct) {
      // نقاط حسب عدد الحروف المكشوفة (أقل كشف = نقاط أعلى)
      const revealed = room.round.revealedMask.split("").filter((c) => c !== "•").length;
      const total = room.round.word.replace(/ /g, "").length;
      const ratio = total ? revealed / total : 1;
      const points = Math.max(5, Math.round(30 * (1 - ratio)));

      player.score += points;

      io.to(code).emit("toast", { type: "success", text: `إجابة صحيحة! +${points} نقطة 🎉` });
      // مستوى جديد تلقائياً
      nextLevel(code);
      return;
    }

    // خطأ => اكشف حرفين إضافيين وبدّل الدور
    const maskArr = Array.from(room.round.revealedMask);
    revealNext(maskArr, room.round.word, 2);
    room.round.revealedMask = maskArr.join("");
    room.round.revealCount += 2;

    room.turn = (room.turn + 1) % room.players.length;
    broadcastRoom(code);
    io.to(code).emit("toast", { type: "info", text: "خطأ ❌ تم كشف حروف إضافية وتبدّل الدور." });

    // إذا انكشفت كل الحروف ولم ينجح أحد => انتقل للمستوى التالي
    if (!room.round.revealedMask.includes("•")) {
      io.to(code).emit("toast", { type: "info", text: "انكشفت الكلمة بالكامل! ننتقل للمستوى التالي." });
      nextLevel(code);
    }
  });

  socket.on("game:end", ({ roomCode }) => {
    const code = String(roomCode || "").toUpperCase().trim();
    const room = rooms.get(code);
    if (!room) return;
    if (socket.id !== room.hostId) return;
    endGame(code);
  });

  socket.on("disconnect", () => {
    // تنظيف الغرف
    for (const [code, room] of rooms.entries()) {
      const idx = room.players.findIndex((p) => p.id === socket.id);
      if (idx !== -1) {
        room.players.splice(idx, 1);

        // إذا خرج المضيف: اجعل الآخر مضيفًا
        if (room.hostId === socket.id) {
          room.hostId = room.players[0]?.id || null;
        }

        io.to(code).emit("toast", { type: "error", text: "خرج لاعب من الغرفة." });

        if (room.players.length === 0) {
          rooms.delete(code);
        } else {
          // إذا كانت اللعبة شغالة وتبقى لاعب واحد: أنهِ اللعبة
          if (room.status === "playing") room.status = "ended";
          room.turn = 0;
          broadcastRoom(code);
        }
        break;
      }
    }
  });
});

server.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
