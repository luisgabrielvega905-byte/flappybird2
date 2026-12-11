(() => {
  "use strict";

  // =========================================================================
  // 1. Referencias al DOM y Canvas
  // =========================================================================
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");

  const scoreEl = document.getElementById("score");
  const bestScoreEl = document.getElementById("best-score");
  const finalScoreEl = document.getElementById("final-score");
  const finalBestEl = document.getElementById("final-best");
  const newRecordBadgeEl = document.getElementById("new-record-badge");
  const soundBtn = document.getElementById("sound-btn");

  const startOverlay = document.getElementById("start-overlay");
  const pauseOverlay = document.getElementById("pause-overlay");
  const gameoverOverlay = document.getElementById("gameover-overlay");

  const startBtn = document.getElementById("start-btn");
  const resumeBtn = document.getElementById("resume-btn");
  const restartBtn = document.getElementById("restart-btn");

  const STORAGE_KEY = "flappy_bird_best_score_v1";

  // =========================================================================
  // 2. Sonidos sintetizados con Web Audio API (sin archivos externos)
  // =========================================================================
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.enabled = true;
    }

    ensureContext() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          this.ctx = new AudioCtx();
        }
      }
      if (this.ctx && this.ctx.state === "suspended") {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    playTone({ freqStart, freqEnd, duration, type = "sine", gainPeak = 0.12 }) {
      const audioCtx = this.ensureContext();
      if (!audioCtx) return;

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      if (freqEnd !== undefined) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
      }

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(gainPeak, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(gain);
      gain.connect(audioCtx.destination);

      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    flap() {
      this.playTone({
        freqStart: 320,
        freqEnd: 580,
        duration: 0.11,
        type: "triangle",
        gainPeak: 0.11
      });
    }

    score() {
      this.playTone({
        freqStart: 660,
        freqEnd: 990,
        duration: 0.13,
        type: "sine",
        gainPeak: 0.1
      });
    }

    hit() {
      this.playTone({
        freqStart: 190,
        freqEnd: 55,
        duration: 0.24,
        type: "sawtooth",
        gainPeak: 0.14
      });
    }

    toggle() {
      this.enabled = !this.enabled;
      if (this.enabled) {
        this.ensureContext();
      }
      return this.enabled;
    }
  }

  const sound = new SoundEngine();

  // =========================================================================
  // 3. Configuración y estado del juego
  // =========================================================================
  const CONFIG = {
    width: canvas.width,
    height: canvas.height,
    groundHeight: 86,
    gravity: 1580,          // px/s^2
    flapImpulse: -455,      // px/s (velocidad negativa = hacia arriba)
    maxFallSpeed: 640,
    pipeSpeed: 175,         // px/s
    pipeWidth: 68,
    pipeGap: 148,           // separación vertical entre tubería superior e inferior
    pipeSpawnInterval: 1.55,// segundos entre tuberías
    pipeMinTop: 64,
    pipeMarginBottom: 64,
    birdX: 108,
    birdRadius: 16
  };

  const STATES = {
    START: "START",
    PLAYING: "PLAYING",
    PAUSED: "PAUSED",
    GAMEOVER: "GAMEOVER"
  };

  let bestScore = loadBestScore();
  bestScoreEl.textContent = String(bestScore);

  const state = {
    mode: STATES.START,
    score: 0,
    isNewRecord: false,
    lastTimestamp: 0,
    spawnTimer: 0,
    groundScroll: 0,
    cloudScroll: 0,
    flashAlpha: 0,
    bird: createBird()
  };

  let pipes = [];

  function loadBestScore() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      const parsed = Number(saved);
      return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : 0;
    } catch {
      return 0;
    }
  }

  function saveBestScore(value) {
    try {
      localStorage.setItem(STORAGE_KEY, String(value));
    } catch {
      // Ignorar si localStorage no está disponible
    }
  }

  function createBird() {
    return {
      x: CONFIG.birdX,
      y: (CONFIG.height - CONFIG.groundHeight) * 0.45,
      vy: 0,
      radius: CONFIG.birdRadius,
      rotation: 0,
      wingPhase: 0
    };
  }

  // =========================================================================
  // 4. Control de estados y UI
  // =========================================================================
  function setOverlay(overlay, visible) {
    overlay.classList.toggle("hidden", !visible);
  }

  function syncOverlays() {
    setOverlay(startOverlay, state.mode === STATES.START);
    setOverlay(pauseOverlay, state.mode === STATES.PAUSED);
    setOverlay(gameoverOverlay, state.mode === STATES.GAMEOVER);
  }

  function updateScoreDisplay() {
    scoreEl.textContent = String(state.score);
    bestScoreEl.textContent = String(bestScore);
  }

  function resetRun({ autoStart = false } = {}) {
    state.score = 0;
    state.isNewRecord = false;
    state.spawnTimer = 0.35; // Primera tubería aparece pronto sin ser injusta
    state.flashAlpha = 0;
    state.bird = createBird();
    pipes = [];

    newRecordBadgeEl.classList.add("hidden");
    updateScoreDisplay();

    state.mode = autoStart ? STATES.PLAYING : STATES.START;
    state.lastTimestamp = performance.now();
    syncOverlays();
  }

  function startGame() {
    resetRun({ autoStart: true });
    flapBird();
  }

  function togglePause() {
    if (state.mode === STATES.PLAYING) {
      state.mode = STATES.PAUSED;
      syncOverlays();
    } else if (state.mode === STATES.PAUSED) {
      state.mode = STATES.PLAYING;
      state.lastTimestamp = performance.now();
      syncOverlays();
    }
  }

  function triggerGameOver() {
    if (state.mode === STATES.GAMEOVER) return;

    state.mode = STATES.GAMEOVER;
    state.flashAlpha = 0.65;
    sound.hit();

    if (state.score > bestScore) {
      bestScore = state.score;
      state.isNewRecord = true;
      saveBestScore(bestScore);
    }

    finalScoreEl.textContent = String(state.score);
    finalBestEl.textContent = String(bestScore);
    newRecordBadgeEl.classList.toggle("hidden", !state.isNewRecord);
    updateScoreDisplay();
    syncOverlays();
  }

  function flapBird() {
    if (state.mode !== STATES.PLAYING) return;
    state.bird.vy = CONFIG.flapImpulse;
    state.bird.wingPhase = 0;
    sound.flap();
  }

  // =========================================================================
  // 5. Lógica de simulación y colisiones
  // =========================================================================
  function spawnPipePair() {
    const playableHeight = CONFIG.height - CONFIG.groundHeight;
    const minTop = CONFIG.pipeMinTop;
    const maxTop = playableHeight - CONFIG.pipeGap - CONFIG.pipeMarginBottom;
    const safeMaxTop = Math.max(minTop + 20, maxTop);
    const topHeight = Math.floor(Math.random() * (safeMaxTop - minTop + 1)) + minTop;

    pipes.push({
      x: CONFIG.width + 12,
      width: CONFIG.pipeWidth,
      topHeight,
      bottomY: topHeight + CONFIG.pipeGap,
      passed: false
    });
  }

  // Colisión círculo (pájaro) vs rectángulo (tubería)
  function circleIntersectsRect(cx, cy, cr, rx, ry, rw, rh) {
    const closestX = Math.max(rx, Math.min(cx, rx + rw));
    const closestY = Math.max(ry, Math.min(cy, ry + rh));
    const dx = cx - closestX;
    const dy = cy - closestY;
    return dx * dx + dy * dy < cr * cr;
  }

  function update(dt) {
    // Suavizar destello de impacto incluso tras Game Over
    if (state.flashAlpha > 0) {
      state.flashAlpha = Math.max(0, state.flashAlpha - dt * 2.4);
    }

    if (state.mode === STATES.START) {
      // Animación suave de espera en pantalla inicial
      state.cloudScroll = (state.cloudScroll + 16 * dt) % CONFIG.width;
      state.groundScroll = (state.groundScroll + CONFIG.pipeSpeed * 0.65 * dt) % 48;
      state.bird.wingPhase += dt * 9;
      const baseY = (CONFIG.height - CONFIG.groundHeight) * 0.45;
      state.bird.y = baseY + Math.sin(performance.now() * 0.0045) * 9;
      state.bird.rotation = 0;
      return;
    }

    if (state.mode !== STATES.PLAYING) {
      return;
    }

    // Desplazamiento de fondo y suelo
    state.cloudScroll = (state.cloudScroll + 22 * dt) % CONFIG.width;
    state.groundScroll = (state.groundScroll + CONFIG.pipeSpeed * dt) % 48;

    // Física del pájaro
    const bird = state.bird;
    bird.vy = Math.min(CONFIG.maxFallSpeed, bird.vy + CONFIG.gravity * dt);
    bird.y += bird.vy * dt;
    bird.wingPhase += dt * (bird.vy < 0 ? 18 : 10);

    // Rotación natural según velocidad vertical
    const targetRotation =
      bird.vy < 0
        ? -0.42
        : Math.min(Math.PI * 0.42, ((bird.vy - 120) / CONFIG.maxFallSpeed) * (Math.PI * 0.42));
    bird.rotation += (targetRotation - bird.rotation) * Math.min(1, dt * 14);

    // Límite superior del cielo
    if (bird.y - bird.radius < 0) {
      bird.y = bird.radius;
      bird.vy = 0;
    }

    // Colisión con el suelo
    const groundY = CONFIG.height - CONFIG.groundHeight;
    if (bird.y + bird.radius >= groundY) {
      bird.y = groundY - bird.radius;
      triggerGameOver();
      return;
    }

    // Generar nuevas tuberías
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnPipePair();
      state.spawnTimer = CONFIG.pipeSpawnInterval;
    }

    // Actualizar tuberías, puntaje y colisiones
    const hitRadius = bird.radius * 0.86; // Margen ligeramente indulgente
    for (let i = pipes.length - 1; i >= 0; i--) {
      const pipe = pipes[i];
      pipe.x -= CONFIG.pipeSpeed * dt;

      // Sumar punto al cruzar el centro de la tubería
      if (!pipe.passed && pipe.x + pipe.width * 0.5 < bird.x) {
        pipe.passed = true;
        state.score += 1;
        sound.score();
        updateScoreDisplay();
      }

      // Colisión con tubería superior o inferior
      const hitTop = circleIntersectsRect(
        bird.x,
        bird.y,
        hitRadius,
        pipe.x,
        0,
        pipe.width,
        pipe.topHeight
      );
      const hitBottom = circleIntersectsRect(
        bird.x,
        bird.y,
        hitRadius,
        pipe.x,
        pipe.bottomY,
        pipe.width,
        groundY - pipe.bottomY
      );

      if (hitTop || hitBottom) {
        triggerGameOver();
        return;
      }

      // Eliminar tuberías fuera de pantalla
      if (pipe.x + pipe.width < -20) {
        pipes.splice(i, 1);
      }
    }
  }

  // =========================================================================
  // 6. Renderizado en Canvas
  // =========================================================================
  function drawBackground() {
    const groundY = CONFIG.height - CONFIG.groundHeight;

    // Cielo degradado
    const skyGrad = ctx.createLinearGradient(0, 0, 0, groundY);
    skyGrad.addColorStop(0, "#38bdf8");
    skyGrad.addColorStop(0.72, "#bae6fd");
    skyGrad.addColorStop(1, "#e0f2fe");
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, CONFIG.width, groundY);

    // Nubes suaves con desplazamiento continuo
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    const cloudOffsets = [60, 210, 345];
    for (const baseX of cloudOffsets) {
      const x = ((baseX - state.cloudScroll) % (CONFIG.width + 120) + (CONFIG.width + 120)) % (CONFIG.width + 120) - 60;
      const y = baseX === 210 ? 95 : baseX === 60 ? 145 : 72;
      drawCloud(x, y, baseX === 210 ? 1.1 : 0.85);
    }

    // Horizonte de ciudad / colinas suaves
    ctx.fillStyle = "#7dd3fc";
    for (let x = 0; x < CONFIG.width + 80; x += 70) {
      const h = ((x * 19) % 45) + 35;
      ctx.fillRect(x, groundY - h, 52, h);
    }
  }

  function drawCloud(x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.arc(16, -5, 22, 0, Math.PI * 2);
    ctx.arc(36, 0, 17, 0, Math.PI * 2);
    ctx.arc(18, 6, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawPipes() {
    const groundY = CONFIG.height - CONFIG.groundHeight;
    const lipHeight = 24;
    const lipOverhang = 5;

    for (const pipe of pipes) {
      // Cuerpo tubería superior
      drawPipeSegment(pipe.x, 0, pipe.width, pipe.topHeight);
      // Boca tubería superior
      if (pipe.topHeight >= lipHeight) {
        drawPipeSegment(
          pipe.x - lipOverhang,
          pipe.topHeight - lipHeight,
          pipe.width + lipOverhang * 2,
          lipHeight
        );
      }

      // Cuerpo tubería inferior
      const bottomHeight = groundY - pipe.bottomY;
      drawPipeSegment(pipe.x, pipe.bottomY, pipe.width, bottomHeight);
      // Boca tubería inferior
      if (bottomHeight >= lipHeight) {
        drawPipeSegment(
          pipe.x - lipOverhang,
          pipe.bottomY,
          pipe.width + lipOverhang * 2,
          lipHeight
        );
      }
    }
  }

  function drawPipeSegment(x, y, w, h) {
    if (h <= 0) return;
    const grad = ctx.createLinearGradient(x, 0, x + w, 0);
    grad.addColorStop(0, "#15803d");
    grad.addColorStop(0.28, "#4ade80");
    grad.addColorStop(0.65, "#22c55e");
    grad.addColorStop(1, "#14532d");

    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);

    ctx.strokeStyle = "#052e16";
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2));
  }

  function drawGround() {
    const groundY = CONFIG.height - CONFIG.groundHeight;
    const grassHeight = 18;

    // Tierra
    ctx.fillStyle = "#d97706";
    ctx.fillRect(0, groundY, CONFIG.width, CONFIG.groundHeight);

    // Franja superior de césped
    ctx.fillStyle = "#65a30d";
    ctx.fillRect(0, groundY, CONFIG.width, grassHeight);

    // Patrón diagonal animado en el césped
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, groundY, CONFIG.width, grassHeight);
    ctx.clip();

    ctx.fillStyle = "#84cc16";
    for (let x = -48 - state.groundScroll; x < CONFIG.width + 48; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, groundY + grassHeight);
      ctx.lineTo(x + 12, groundY);
      ctx.lineTo(x + 22, groundY);
      ctx.lineTo(x + 10, groundY + grassHeight);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    // Línea divisoria
    ctx.strokeStyle = "#365314";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, groundY);
    ctx.lineTo(CONFIG.width, groundY);
    ctx.stroke();
  }

  function drawBird() {
    const { bird } = state;

    ctx.save();
    ctx.translate(bird.x, bird.y);
    ctx.rotate(bird.rotation);

    // Cuerpo del pájaro
    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    ctx.arc(0, 0, bird.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#854d0e";
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Vientre claro
    ctx.fillStyle = "#fef08a";
    ctx.beginPath();
    ctx.arc(-2, 5, bird.radius * 0.62, 0, Math.PI);
    ctx.fill();

    // Ojo
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(6, -4, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.arc(7.8, -4, 2.4, 0, Math.PI * 2);
    ctx.fill();

    // Pico
    ctx.fillStyle = "#f97316";
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(22, 3.5);
    ctx.lineTo(12, 7.5);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "#7c2d12";
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Ala animada
    const wingOffset = Math.sin(bird.wingPhase) * 4.5;
    ctx.fillStyle = "#fef9c3";
    ctx.beginPath();
    ctx.ellipse(-4, 2 + wingOffset * 0.5, 8.5, 5.2, -0.25, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#854d0e";
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.restore();
  }

  function drawFlash() {
    if (state.flashAlpha <= 0) return;
    ctx.fillStyle = `rgba(255, 255, 255, ${state.flashAlpha})`;
    ctx.fillRect(0, 0, CONFIG.width, CONFIG.height);
  }

  function render() {
    ctx.clearRect(0, 0, CONFIG.width, CONFIG.height);
    drawBackground();
    drawPipes();
    drawGround();
    drawBird();
    drawFlash();
  }

  // =========================================================================
  // 7. Bucle principal (requestAnimationFrame con delta time estable)
  // =========================================================================
  function loop(timestamp) {
    if (!state.lastTimestamp) {
      state.lastTimestamp = timestamp;
    }
    // Limitar dt a 0.05s para evitar saltos bruscos al cambiar de pestaña
    const dt = Math.min(0.05, Math.max(0, (timestamp - state.lastTimestamp) / 1000));
    state.lastTimestamp = timestamp;

    update(dt);
    render();

    requestAnimationFrame(loop);
  }

  // =========================================================================
  // 8. Eventos de teclado, ratón/táctil y botones
  // =========================================================================
  function updateSoundButton() {
    soundBtn.textContent = sound.enabled ? "🔊" : "🔇";
  }

  soundBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    sound.toggle();
    updateSoundButton();
  });

  startBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    startGame();
  });

  resumeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    togglePause();
  });

  restartBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    startGame();
  });

  // Clic o toque en el canvas para jugar / aletear
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    if (state.mode === STATES.PLAYING) {
      flapBird();
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.repeat) return;

    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW") {
      e.preventDefault();
      if (state.mode === STATES.START) {
        startGame();
      } else if (state.mode === STATES.PLAYING) {
        flapBird();
      } else if (state.mode === STATES.GAMEOVER) {
        startGame();
      }
    } else if (e.code === "KeyP" || e.code === "Escape") {
      if (state.mode === STATES.PLAYING || state.mode === STATES.PAUSED) {
        e.preventDefault();
        togglePause();
      }
    } else if (e.code === "KeyM") {
      e.preventDefault();
      sound.toggle();
      updateSoundButton();
    }
  });

  // Pausar automáticamente si el usuario cambia de pestaña mientras juega
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && state.mode === STATES.PLAYING) {
      togglePause();
    }
  });

  // Inicialización
  updateSoundButton();
  syncOverlays();
  requestAnimationFrame(loop);
})();
