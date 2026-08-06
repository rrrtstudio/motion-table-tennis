(() => {
  "use strict";

  const canvas = document.querySelector("#gameCanvas");
  const ctx = canvas.getContext("2d");

  const dom = {
    hud: document.querySelector("#hud"),
    playerScore: document.querySelector("#playerScore"),
    cpuScore: document.querySelector("#cpuScore"),
    pauseButton: document.querySelector("#pauseButton"),
    restartButton: document.querySelector("#restartButton"),
    exitButton: document.querySelector("#exitButton"),
    safetyOverlay: document.querySelector("#safetyOverlay"),
    tutorialOverlay: document.querySelector("#tutorialOverlay"),
    pauseOverlay: document.querySelector("#pauseOverlay"),
    startButton: document.querySelector("#startButton"),
    permissionMessage: document.querySelector("#permissionMessage"),
    difficultyOptions: document.querySelector("#difficultyOptions"),
  };

  const TABLE = {
    halfWidth: 1.0,
    halfLength: 1.8,
    playerY: 1.62,
    cpuY: -1.62,
    netHeight: 0.19,
    ballRadius: 0.055,
    gravity: -2.65,
  };

  const DIFFICULTIES = {
    easy: {
      speed: 1.15,
      reachX: 0.43,
      reachZ: 0.43,
      error: 0.2,
      aimScatter: 0.34,
      label: "初級",
    },
    normal: {
      speed: 1.75,
      reachX: 0.38,
      reachZ: 0.38,
      error: 0.11,
      aimScatter: 0.22,
      label: "中級",
    },
    hard: {
      speed: 2.55,
      reachX: 0.34,
      reachZ: 0.34,
      error: 0.055,
      aimScatter: 0.12,
      label: "上級",
    },
  };

  const FUTURE_MODES = {
    targetPractice: false,
    rallyChallenge: false,
    worldRanking: false,
    onlineMatch: false,
    smash: false,
    spin: false,
    arMode: false,
  };

  const STORAGE_KEYS = {
    tutorialSeen: "motionTableTennisTutorialSeen",
  };

  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
  const lerp = (a, b, t) => a + (b - a) * t;
  const ease = (value, target, factor) => value + (target - value) * clamp(factor, 0, 1);
  const randomRange = (min, max) => min + Math.random() * (max - min);

  class SensorInput {
    constructor() {
      this.available = false;
      this.permissionGranted = false;
      this.orientationSamples = 0;
      this.motionSamples = 0;
      this.baseBeta = null;
      this.baseGamma = null;
      this.targetX = 0;
      this.targetZ = 0.44;
      this.x = 0;
      this.z = 0.44;
      this.previousX = 0;
      this.previousZ = 0.44;
      this.vx = 0;
      this.vz = 0;
      this.swingEnergy = 0;
      this.impulseX = 0;
      this.impulseZ = 0;
      this.gravity = { x: 0, y: 0, z: 0 };
      this.status = "";
      this.boundOrientation = (event) => this.handleOrientation(event);
      this.boundMotion = (event) => this.handleMotion(event);
    }

    async requestAccess() {
      const hasOrientation = "DeviceOrientationEvent" in window;
      const hasMotion = "DeviceMotionEvent" in window;
      this.available = hasOrientation || hasMotion;

      if (!this.available) {
        this.status = "この端末ではモーションセンサーが見つかりません。スマホで開いてください。";
        return false;
      }

      try {
        const permissionRequests = [];

        if (typeof window.DeviceOrientationEvent?.requestPermission === "function") {
          permissionRequests.push({
            type: "orientation",
            request: window.DeviceOrientationEvent.requestPermission(),
          });
        }

        if (typeof window.DeviceMotionEvent?.requestPermission === "function") {
          permissionRequests.push({
            type: "motion",
            request: window.DeviceMotionEvent.requestPermission(),
          });
        }

        const responses = await Promise.all(
          permissionRequests.map(async (item) => ({
            type: item.type,
            response: await item.request,
          })),
        );

        const denied = responses.find((item) => item.response !== "granted");
        if (denied?.type === "orientation") {
          this.status = "ジャイロセンサーの許可が必要です。";
          return false;
        }

        if (denied?.type === "motion") {
          this.status = "加速度センサーの許可が必要です。";
          return false;
        }
      } catch (error) {
        this.status = "センサー許可を取得できませんでした。HTTPSのページで開いてください。";
        return false;
      }

      this.permissionGranted = true;
      this.resetCalibration();
      window.removeEventListener("deviceorientation", this.boundOrientation);
      window.removeEventListener("devicemotion", this.boundMotion);
      window.addEventListener("deviceorientation", this.boundOrientation, { passive: true });
      window.addEventListener("devicemotion", this.boundMotion, { passive: true });
      return true;
    }

    resetCalibration() {
      this.baseBeta = null;
      this.baseGamma = null;
      this.targetX = 0;
      this.targetZ = 0.44;
      this.x = 0;
      this.z = 0.44;
      this.previousX = 0;
      this.previousZ = 0.44;
      this.vx = 0;
      this.vz = 0;
      this.swingEnergy = 0;
      this.impulseX = 0;
      this.impulseZ = 0;
      this.motionSamples = 0;
      this.orientationSamples = 0;
      this.gravity = { x: 0, y: 0, z: 0 };
    }

    handleOrientation(event) {
      const beta = Number(event.beta);
      const gamma = Number(event.gamma);
      if (!Number.isFinite(beta) || !Number.isFinite(gamma)) {
        return;
      }

      if (this.baseBeta === null || this.baseGamma === null) {
        this.baseBeta = beta;
        this.baseGamma = gamma;
      }

      this.orientationSamples += 1;
      const rawX = clamp((gamma - this.baseGamma) / 20, -1, 1);
      const rawZ = clamp((this.baseBeta - beta) / 18, -1, 1);
      this.targetX = rawX * 0.84 + this.impulseX * 0.16;
      this.targetZ = 0.44 + rawZ * 0.34 + this.impulseZ * 0.1;
    }

    handleMotion(event) {
      const source = event.accelerationIncludingGravity || event.acceleration;
      if (!source) {
        return;
      }

      const raw = {
        x: Number(source.x) || 0,
        y: Number(source.y) || 0,
        z: Number(source.z) || 0,
      };

      this.motionSamples += 1;
      this.gravity.x = ease(this.gravity.x, raw.x, 0.08);
      this.gravity.y = ease(this.gravity.y, raw.y, 0.08);
      this.gravity.z = ease(this.gravity.z, raw.z, 0.08);

      const dynamicX = raw.x - this.gravity.x;
      const dynamicY = raw.y - this.gravity.y;
      const dynamicZ = raw.z - this.gravity.z;
      const rotation = event.rotationRate || {};
      const yaw = Number(rotation.alpha) || 0;
      const roll = Number(rotation.gamma) || 0;
      const movement = Math.hypot(dynamicX, dynamicY, dynamicZ) + Math.hypot(yaw, roll) * 0.012;

      this.swingEnergy = ease(this.swingEnergy, clamp(movement / 11, 0, 1), 0.24);
      this.impulseX = clamp(this.impulseX + dynamicX * 0.006 + roll * 0.0008, -0.45, 0.45);
      this.impulseZ = clamp(this.impulseZ - dynamicY * 0.004, -0.34, 0.34);
    }

    update(dt) {
      this.impulseX *= Math.pow(0.06, dt);
      this.impulseZ *= Math.pow(0.08, dt);
      this.swingEnergy *= Math.pow(0.28, dt);

      const nextX = clamp(this.targetX + this.impulseX, -1, 1);
      const nextZ = clamp(this.targetZ + this.impulseZ, 0.14, 0.86);
      const smoothing = this.orientationSamples > 0 ? 14 : 8;
      this.previousX = this.x;
      this.previousZ = this.z;
      this.x = ease(this.x, nextX, 1 - Math.exp(-smoothing * dt));
      this.z = ease(this.z, nextZ, 1 - Math.exp(-smoothing * dt));
      this.vx = dt > 0 ? (this.x - this.previousX) / dt : 0;
      this.vz = dt > 0 ? (this.z - this.previousZ) / dt : 0;
    }
  }

  class Paddle {
    constructor(side) {
      this.side = side;
      this.x = 0;
      this.z = 0.44;
      this.vx = 0;
      this.vz = 0;
      this.swing = 0;
    }

    setFromSensor(sensor) {
      const previousX = this.x;
      const previousZ = this.z;
      this.x = sensor.x * (TABLE.halfWidth - 0.18);
      this.z = clamp(sensor.z, 0.16, 0.88);
      this.vx = sensor.vx * 0.9 + (this.x - previousX) * 3.2;
      this.vz = sensor.vz * 0.9 + (this.z - previousZ) * 3.2;
      this.swing = sensor.swingEnergy;
    }
  }

  class Ball {
    constructor() {
      this.reset("toPlayer");
    }

    reset(direction) {
      const toPlayer = direction === "toPlayer";
      this.x = randomRange(-0.2, 0.2);
      this.y = toPlayer ? -0.82 : 0.82;
      this.z = 0.36;
      this.vx = randomRange(-0.15, 0.15);
      this.vy = toPlayer ? randomRange(1.16, 1.34) : randomRange(-1.16, -1.34);
      this.vz = randomRange(1.05, 1.35);
      this.lastBounceAt = -1;
      this.trail = [];
    }

    snapshotTrail() {
      this.trail.unshift({ x: this.x, y: this.y, z: this.z });
      if (this.trail.length > 8) {
        this.trail.pop();
      }
    }
  }

  class CpuOpponent {
    constructor() {
      this.x = 0;
      this.z = 0.42;
      this.vx = 0;
      this.vz = 0;
      this.targetX = 0;
      this.targetZ = 0.42;
      this.errorX = 0;
      this.errorZ = 0;
      this.errorTimer = 0;
    }

    update(dt, ball, difficulty) {
      const settings = DIFFICULTIES[difficulty];
      let desiredX = 0;
      let desiredZ = 0.42;

      if (ball.vy < 0) {
        const timeToReach = Math.abs((ball.y - TABLE.cpuY) / Math.max(Math.abs(ball.vy), 0.2));
        desiredX = clamp(ball.x + ball.vx * timeToReach, -TABLE.halfWidth + 0.14, TABLE.halfWidth - 0.14);
        desiredZ = clamp(ball.z + ball.vz * timeToReach + 0.5 * TABLE.gravity * timeToReach * timeToReach, 0.2, 0.8);
      }

      this.errorTimer -= dt;
      if (this.errorTimer <= 0) {
        this.errorX = randomRange(-settings.error, settings.error);
        this.errorZ = randomRange(-settings.error * 0.6, settings.error * 0.6);
        this.errorTimer = randomRange(0.16, 0.28);
      }

      this.targetX = desiredX + this.errorX;
      this.targetZ = desiredZ + this.errorZ;
      const previousX = this.x;
      const previousZ = this.z;
      this.x += clamp(this.targetX - this.x, -settings.speed * dt, settings.speed * dt);
      this.z += clamp(this.targetZ - this.z, -settings.speed * dt, settings.speed * dt);
      this.z = clamp(this.z, 0.18, 0.84);
      this.vx = dt > 0 ? (this.x - previousX) / dt : 0;
      this.vz = dt > 0 ? (this.z - previousZ) / dt : 0;
    }
  }

  class TableTennisGame {
    constructor(sensor) {
      this.sensor = sensor;
      this.player = new Paddle("player");
      this.cpu = new CpuOpponent();
      this.ball = new Ball();
      this.phase = "safety";
      this.difficulty = "easy";
      this.score = { player: 0, cpu: 0 };
      this.lastTime = 0;
      this.serveDelay = 0;
      this.nextServeDirection = "toPlayer";
      this.hitFlash = 0;
    }

    start(difficulty) {
      this.difficulty = difficulty;
      this.score.player = 0;
      this.score.cpu = 0;
      this.player = new Paddle("player");
      this.cpu = new CpuOpponent();
      this.nextServeDirection = "toPlayer";
      this.resetRally();
      this.phase = "playing";
      this.updateScore();
    }

    resetRally() {
      this.ball.reset(this.nextServeDirection);
      this.serveDelay = 0.65;
    }

    restart() {
      if (this.phase === "safety") {
        return;
      }
      this.score.player = 0;
      this.score.cpu = 0;
      this.nextServeDirection = "toPlayer";
      this.resetRally();
      this.phase = "playing";
      this.updateScore();
      dom.pauseOverlay.hidden = true;
    }

    togglePause() {
      if (this.phase === "playing") {
        this.phase = "paused";
        dom.pauseOverlay.hidden = false;
      } else if (this.phase === "paused") {
        this.phase = "playing";
        dom.pauseOverlay.hidden = true;
      }
    }

    exit() {
      this.phase = "safety";
      dom.hud.hidden = true;
      dom.pauseOverlay.hidden = true;
      dom.tutorialOverlay.hidden = true;
      dom.safetyOverlay.hidden = false;
      dom.permissionMessage.textContent = "";
    }

    updateScore() {
      dom.playerScore.textContent = String(this.score.player);
      dom.cpuScore.textContent = String(this.score.cpu);
    }

    pointTo(winner) {
      this.score[winner] += 1;
      this.updateScore();
      this.nextServeDirection = winner === "player" ? "toCpu" : "toPlayer";
      this.resetRally();
    }

    update(dt) {
      this.sensor.update(dt);
      this.player.setFromSensor(this.sensor);

      if (this.phase !== "playing") {
        return;
      }

      this.cpu.update(dt, this.ball, this.difficulty);
      this.hitFlash = Math.max(0, this.hitFlash - dt);

      if (this.serveDelay > 0) {
        this.serveDelay -= dt;
        return;
      }

      this.stepPhysics(dt);
    }

    stepPhysics(dt) {
      const ball = this.ball;
      const previous = { x: ball.x, y: ball.y, z: ball.z };
      ball.snapshotTrail();
      ball.vz += TABLE.gravity * dt;
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      ball.z += ball.vz * dt;
      ball.vx *= Math.pow(0.995, dt * 60);
      ball.vy *= Math.pow(0.998, dt * 60);

      this.handleNet(previous);
      this.handleTableBounce(previous);
      this.handlePlayerHit(previous);
      this.handleCpuHit(previous);
      this.handleScoreBounds();
    }

    handleNet(previous) {
      const ball = this.ball;
      const crossedNet = (previous.y < 0 && ball.y >= 0) || (previous.y > 0 && ball.y <= 0);
      if (!crossedNet || Math.abs(ball.x) > TABLE.halfWidth || ball.z > TABLE.netHeight + TABLE.ballRadius) {
        return;
      }

      ball.y = previous.y;
      ball.vy *= -0.48;
      ball.vz = Math.max(ball.vz, 0.55);
    }

    handleTableBounce() {
      const ball = this.ball;
      const insideTable =
        Math.abs(ball.x) <= TABLE.halfWidth && Math.abs(ball.y) <= TABLE.halfLength;

      if (!insideTable || ball.z > TABLE.ballRadius || ball.vz >= 0) {
        return;
      }

      ball.z = TABLE.ballRadius;
      ball.vz = Math.abs(ball.vz) * 0.86;
      ball.vx *= 0.94;
      ball.vy *= 0.97;
      ball.lastBounceAt = performance.now();
    }

    handlePlayerHit(previous) {
      const ball = this.ball;
      if (!(previous.y < TABLE.playerY && ball.y >= TABLE.playerY && ball.vy > 0)) {
        return;
      }

      const dx = ball.x - this.player.x;
      const dz = ball.z - this.player.z;
      const reachX = 0.46;
      const reachZ = 0.44;
      const inFace = dx * dx / (reachX * reachX) + dz * dz / (reachZ * reachZ) <= 1.18;
      if (!inFace) {
        return;
      }

      const contactX = clamp(dx / reachX, -1, 1);
      const contactZ = clamp(dz / reachZ, -1, 1);
      ball.y = TABLE.playerY - 0.025;
      ball.vy = -clamp(1.34 + this.player.swing * 0.42 + Math.abs(this.player.vz) * 0.06, 1.24, 2.05);
      ball.vx = clamp(contactX * 0.82 + this.player.vx * 0.16, -1.25, 1.25);
      ball.vz = clamp(1.02 + (1 - contactZ) * 0.18 + this.player.swing * 0.48 + Math.max(0, this.player.vz) * 0.08, 0.95, 2.05);
      this.hitFlash = 0.18;
    }

    handleCpuHit(previous) {
      const ball = this.ball;
      const settings = DIFFICULTIES[this.difficulty];
      if (!(previous.y > TABLE.cpuY && ball.y <= TABLE.cpuY && ball.vy < 0)) {
        return;
      }

      const dx = ball.x - this.cpu.x;
      const dz = ball.z - this.cpu.z;
      const inFace =
        dx * dx / (settings.reachX * settings.reachX) + dz * dz / (settings.reachZ * settings.reachZ) <= 1;

      if (!inFace) {
        return;
      }

      const aimX = randomRange(-settings.aimScatter, settings.aimScatter);
      ball.y = TABLE.cpuY + 0.025;
      ball.vy = clamp(Math.abs(ball.vy) * 0.92 + 0.22, 1.12, 1.74);
      ball.vx = clamp((aimX - ball.x) * 0.58 + this.cpu.vx * 0.08, -1.1, 1.1);
      ball.vz = clamp(1.08 + Math.abs(this.cpu.vz) * 0.04 + randomRange(-0.05, 0.14), 0.92, 1.58);
    }

    handleScoreBounds() {
      const ball = this.ball;
      if (ball.y > TABLE.halfLength + 0.45 || (ball.z < -0.22 && ball.y > 0.18)) {
        this.pointTo("cpu");
        return;
      }

      if (ball.y < -TABLE.halfLength - 0.45 || (ball.z < -0.22 && ball.y < -0.18)) {
        this.pointTo("player");
        return;
      }

      if (Math.abs(ball.x) > TABLE.halfWidth + 0.72 && ball.z < 0.18) {
        this.pointTo(ball.vy > 0 ? "cpu" : "player");
      }
    }
  }

  class Renderer {
    constructor(game) {
      this.game = game;
      this.width = 0;
      this.height = 0;
      this.pixelRatio = 1;
    }

    resize() {
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(320, Math.round(rect.width));
      const height = Math.max(480, Math.round(rect.height));
      if (canvas.width === width * ratio && canvas.height === height * ratio) {
        return;
      }

      canvas.width = width * ratio;
      canvas.height = height * ratio;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      this.width = width;
      this.height = height;
      this.pixelRatio = ratio;
    }

    project(x, y, z = 0) {
      const depth = clamp((y + TABLE.halfLength) / (TABLE.halfLength * 2), 0, 1);
      const top = this.height * 0.18;
      const bottom = this.height * 0.87;
      const farWidth = this.width * 0.52;
      const nearWidth = this.width * 1.08;
      const tableWidth = lerp(farWidth, nearWidth, depth);
      const centerX = this.width * 0.5;
      const baseY = lerp(top, bottom, depth);
      const lift = z * this.height * lerp(0.2, 0.32, depth);

      return {
        x: centerX + (x / TABLE.halfWidth) * tableWidth * 0.5,
        y: baseY - lift,
        scale: lerp(0.58, 1.2, depth),
        depth,
      };
    }

    draw() {
      this.resize();
      this.drawGym();
      this.drawTable();
      this.drawCpuPaddle();
      this.drawBallTrail();
      this.drawBall();
      this.drawPlayerPaddle();
      this.drawServeHold();
    }

    drawGym() {
      const w = this.width;
      const h = this.height;
      const wall = ctx.createLinearGradient(0, 0, 0, h * 0.56);
      wall.addColorStop(0, "#224d51");
      wall.addColorStop(1, "#173c3b");
      ctx.fillStyle = wall;
      ctx.fillRect(0, 0, w, h);

      ctx.fillStyle = "#274b4c";
      for (let i = 0; i < 5; i += 1) {
        const x = (i + 0.5) * (w / 5);
        ctx.fillRect(x - 1, h * 0.08, 2, h * 0.26);
      }

      ctx.fillStyle = "#f4d78b";
      ctx.globalAlpha = 0.16;
      ctx.fillRect(w * 0.12, h * 0.12, w * 0.22, h * 0.035);
      ctx.fillRect(w * 0.66, h * 0.12, w * 0.22, h * 0.035);
      ctx.globalAlpha = 1;

      const floor = ctx.createLinearGradient(0, h * 0.45, 0, h);
      floor.addColorStop(0, "#49341f");
      floor.addColorStop(1, "#19120d");
      ctx.fillStyle = floor;
      ctx.beginPath();
      ctx.moveTo(0, h * 0.46);
      ctx.lineTo(w, h * 0.46);
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = "rgba(248, 208, 126, 0.18)";
      ctx.lineWidth = 1;
      for (let i = 0; i < 9; i += 1) {
        const y = h * (0.5 + i * 0.065);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y + h * 0.04);
        ctx.stroke();
      }
    }

    drawTable() {
      const nearLeft = this.project(-TABLE.halfWidth, TABLE.halfLength, 0);
      const nearRight = this.project(TABLE.halfWidth, TABLE.halfLength, 0);
      const farRight = this.project(TABLE.halfWidth, -TABLE.halfLength, 0);
      const farLeft = this.project(-TABLE.halfWidth, -TABLE.halfLength, 0);
      const centerNear = this.project(0, TABLE.halfLength, 0);
      const centerFar = this.project(0, -TABLE.halfLength, 0);
      const netLeft = this.project(-TABLE.halfWidth, 0, TABLE.netHeight);
      const netRight = this.project(TABLE.halfWidth, 0, TABLE.netHeight);
      const netBaseLeft = this.project(-TABLE.halfWidth, 0, 0);
      const netBaseRight = this.project(TABLE.halfWidth, 0, 0);

      ctx.fillStyle = "#1d7f78";
      ctx.beginPath();
      ctx.moveTo(farLeft.x, farLeft.y);
      ctx.lineTo(farRight.x, farRight.y);
      ctx.lineTo(nearRight.x, nearRight.y);
      ctx.lineTo(nearLeft.x, nearLeft.y);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "rgba(0, 0, 0, 0.2)";
      ctx.beginPath();
      ctx.moveTo(nearLeft.x, nearLeft.y);
      ctx.lineTo(nearRight.x, nearRight.y);
      ctx.lineTo(nearRight.x - this.width * 0.06, nearRight.y + this.height * 0.035);
      ctx.lineTo(nearLeft.x + this.width * 0.06, nearLeft.y + this.height * 0.035);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = "rgba(247, 255, 245, 0.86)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(farLeft.x, farLeft.y);
      ctx.lineTo(farRight.x, farRight.y);
      ctx.lineTo(nearRight.x, nearRight.y);
      ctx.lineTo(nearLeft.x, nearLeft.y);
      ctx.closePath();
      ctx.stroke();

      ctx.strokeStyle = "rgba(247, 255, 245, 0.55)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(centerFar.x, centerFar.y);
      ctx.lineTo(centerNear.x, centerNear.y);
      ctx.stroke();

      ctx.strokeStyle = "rgba(244, 249, 247, 0.58)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(netBaseLeft.x, netBaseLeft.y);
      ctx.lineTo(netLeft.x, netLeft.y);
      ctx.lineTo(netRight.x, netRight.y);
      ctx.lineTo(netBaseRight.x, netBaseRight.y);
      ctx.stroke();

      ctx.strokeStyle = "rgba(240, 250, 250, 0.3)";
      ctx.lineWidth = 1;
      for (let i = 1; i < 8; i += 1) {
        const t = i / 8;
        ctx.beginPath();
        ctx.moveTo(lerp(netBaseLeft.x, netBaseRight.x, t), lerp(netBaseLeft.y, netBaseRight.y, t));
        ctx.lineTo(lerp(netLeft.x, netRight.x, t), lerp(netLeft.y, netRight.y, t));
        ctx.stroke();
      }
    }

    drawCpuPaddle() {
      const p = this.project(this.game.cpu.x, TABLE.cpuY, this.game.cpu.z);
      this.drawOvalPaddle(p.x, p.y, 30 * p.scale, 19 * p.scale, "#d13f38", 0.82);
    }

    drawPlayerPaddle() {
      const projection = this.project(this.game.player.x, TABLE.playerY, this.game.player.z);
      const radiusX = clamp(this.width * 0.2, 56, 94);
      const radiusY = radiusX * 0.7;
      const visibleBand = this.height - radiusY * 0.64;
      const centerY = Math.max(projection.y, visibleBand) + this.game.hitFlash * 22;
      const centerX = clamp(projection.x, radiusX * 0.28, this.width - radiusX * 0.28);

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, this.height - radiusY * 1.1, this.width, radiusY * 1.2);
      ctx.clip();

      ctx.fillStyle = "rgba(0, 0, 0, 0.22)";
      ctx.beginPath();
      ctx.ellipse(centerX, centerY + radiusY * 0.18, radiusX * 0.95, radiusY * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();

      this.drawOvalPaddle(centerX, centerY, radiusX, radiusY, "#e84b3c", 1);

      ctx.fillStyle = "#7a3d2a";
      ctx.fillRect(centerX - radiusX * 0.16, centerY + radiusY * 0.55, radiusX * 0.32, radiusY * 1.45);
      ctx.restore();
    }

    drawOvalPaddle(x, y, rx, ry, color, alpha) {
      ctx.save();
      ctx.globalAlpha = alpha;
      const gradient = ctx.createRadialGradient(x - rx * 0.25, y - ry * 0.35, rx * 0.12, x, y, rx);
      gradient.addColorStop(0, "#ff8b74");
      gradient.addColorStop(0.52, color);
      gradient.addColorStop(1, "#8f241d");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 244, 233, 0.55)";
      ctx.lineWidth = Math.max(2, rx * 0.045);
      ctx.stroke();
      ctx.restore();
    }

    drawBallTrail() {
      const trail = this.game.ball.trail;
      trail.forEach((point, index) => {
        const p = this.project(point.x, point.y, point.z);
        const alpha = (1 - index / trail.length) * 0.18;
        ctx.fillStyle = `rgba(255, 246, 200, ${alpha})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6 * p.scale, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    drawBall() {
      const ball = this.game.ball;
      const shadow = this.project(ball.x, ball.y, 0);
      const p = this.project(ball.x, ball.y, ball.z);
      const radius = clamp(8 * p.scale + ball.z * 7, 5.5, 15);

      ctx.fillStyle = "rgba(0, 0, 0, 0.22)";
      ctx.beginPath();
      ctx.ellipse(shadow.x, shadow.y + 4 * shadow.scale, radius * 1.1, radius * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();

      const gradient = ctx.createRadialGradient(p.x - radius * 0.34, p.y - radius * 0.38, radius * 0.16, p.x, p.y, radius);
      gradient.addColorStop(0, "#ffffff");
      gradient.addColorStop(0.58, "#fff0b8");
      gradient.addColorStop(1, "#e3a829");
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
      ctx.fill();
    }

    drawServeHold() {
      if (this.game.phase !== "playing" || this.game.serveDelay <= 0) {
        return;
      }

      const ball = this.project(this.game.ball.x, this.game.ball.y, this.game.ball.z);
      ctx.strokeStyle = "rgba(255, 246, 200, 0.8)";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ball.x, ball.y, 24 + Math.sin(performance.now() * 0.012) * 3, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  const sensor = new SensorInput();
  const game = new TableTennisGame(sensor);
  const renderer = new Renderer(game);

  function selectedDifficulty() {
    return dom.difficultyOptions.querySelector("input:checked")?.value || "easy";
  }

  async function startFromSafety() {
    dom.startButton.disabled = true;
    dom.permissionMessage.textContent = "センサーを確認しています。";
    const granted = await sensor.requestAccess();
    dom.startButton.disabled = false;

    if (!granted) {
      dom.permissionMessage.textContent = sensor.status;
      return;
    }

    dom.safetyOverlay.hidden = true;
    dom.hud.hidden = false;
    dom.permissionMessage.textContent = "";
    game.start(selectedDifficulty());

    const tutorialSeen = localStorage.getItem(STORAGE_KEYS.tutorialSeen) === "1";
    if (!tutorialSeen) {
      game.phase = "paused";
      dom.tutorialOverlay.hidden = false;
      window.setTimeout(() => {
        localStorage.setItem(STORAGE_KEYS.tutorialSeen, "1");
        dom.tutorialOverlay.hidden = true;
        if (game.phase === "paused") {
          game.phase = "playing";
        }
      }, 2800);
    }
  }

  function preventPlayTouch(event) {
    if (!dom.safetyOverlay.hidden) {
      return;
    }

    const target = event.target;
    const isButton = target instanceof Element && target.closest("button, label, input");
    if (!isButton) {
      event.preventDefault();
    }
  }

  function bindUi() {
    dom.startButton.addEventListener("click", startFromSafety);
    dom.pauseButton.addEventListener("click", () => game.togglePause());
    dom.restartButton.addEventListener("click", () => game.restart());
    dom.exitButton.addEventListener("click", () => game.exit());
    canvas.addEventListener("touchstart", preventPlayTouch, { passive: false });
    canvas.addEventListener("touchmove", preventPlayTouch, { passive: false });
    window.addEventListener("touchmove", preventPlayTouch, { passive: false });
    window.addEventListener("resize", () => renderer.resize());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && game.phase === "playing") {
        game.togglePause();
      }
    });
  }

  function loop(time) {
    const dt = game.lastTime ? clamp((time - game.lastTime) / 1000, 0, 0.033) : 0;
    game.lastTime = time;
    game.update(dt);
    renderer.draw();
    requestAnimationFrame(loop);
  }

  bindUi();
  renderer.resize();
  requestAnimationFrame(loop);

  window.__motionTableTennis = {
    game,
    sensor,
    futureModes: FUTURE_MODES,
  };
})();
