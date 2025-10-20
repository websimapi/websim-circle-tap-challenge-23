import { hsl } from 'd3-color';
import { getHslStringForLevel, isAngleInArc, getComputedColors } from './utils.js';
import { initAudio, playSuccess, playFail, playStart, getAudioData } from './audio.js';

export const difficulties = {
    easy: { speed: 1.2 * Math.PI, size: 0.4, trackWidthFactor: 0.12 }, 
    medium: { speed: 1.5 * Math.PI, size: 0.25, trackWidthFactor: 0.07 },
    hard: { speed: 1.8 * Math.PI, size: 0.15, trackWidthFactor: 0.035 }
};

export class Game {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.colors = getComputedColors();
        
        // Canvas/Drawing state
        this.devicePixelRatio = window.devicePixelRatio || 1;
        this.size = 0;
        this.radius = 0;
        this.lineWidth = 0;

        // Game state
        this.gameState = 'start';
        this.score = 0;
        this.angle = -Math.PI / 2;
        this.direction = 1;
        this.speed = 0;
        this.targetStartAngle = 0;
        this.targetSize = 0;
        this.lastFrameTime = 0;
        this.animationFrameId = null;
        this.currentDifficulty = 'easy';
        this.replayFrames = [];
        this.replayConfig = {};
        this.level = 0;
        this.tapsThisLevel = 0;
        this.tapsForNextLevel = 1;
        this.currentColorHsl = hsl(getHslStringForLevel(1));
        this.targetColorHsl = hsl(getHslStringForLevel(1));
        this.lastGameData = {};
        this.pulses = [];
        this.lastPulseTime = 0;

        this.onGameOver = null;
        this.onScoreUpdate = null;
        this.onLevelUp = null;

        // Start the permanent render loop
        this.animationFrameId = requestAnimationFrame((t) => this.renderLoop(t));
    }

    resizeCanvas() {
        const parent = this.canvas.parentElement;
        const parentWidth = parent.offsetWidth;
        const parentHeight = parent.offsetHeight;

        let containerSize;

        // On landscape screens (like desktop), we want to simulate a portrait container
        // to keep the game feel consistent with mobile and fit for vertical video.
        if (parentWidth > parentHeight) {
            // Simulate a 9:16 aspect ratio container within the height of the screen.
            const simulatedWidth = parentHeight * (9 / 16);
            // If the simulated width is wider than the actual screen, just use the screen width.
            // Otherwise, use the simulated width. This creates a virtual "phone screen" area.
            containerSize = Math.min(simulatedWidth, parentWidth);
        } else {
            // On portrait screens (mobile), the width is the limiting factor.
            containerSize = parentWidth;
        }

        // Apply a scaling factor to the container size to determine the final canvas size.
        const canvasSize = containerSize * 0.9;
        
        this.canvas.style.width = `${canvasSize}px`;
        this.canvas.style.height = `${canvasSize}px`;

        this.size = canvasSize * this.devicePixelRatio;
        this.canvas.width = this.size;
        this.canvas.height = this.size;
        
        this.radius = this.size * 0.4;
        this.lineWidth = this.size * difficulties[this.currentDifficulty].trackWidthFactor;
        
        // No need to call draw() here anymore, the render loop handles it.
    }

    generateNewTarget() {
        this.targetStartAngle = Math.random() * Math.PI * 2;
    }

    start(difficulty) {
        this.currentDifficulty = difficulty;
        this.resizeCanvas();

        initAudio();
        playStart();
        
        const settings = difficulties[difficulty];
        this.speed = settings.speed;
        this.targetSize = settings.size;

        this.score = 0;
        this.angle = -Math.PI / 2;
        this.direction = 1;

        this.level = 1; // Start at level 1, not 0
        this.tapsThisLevel = 0;
        this.tapsForNextLevel = 1;
        
        this.currentColorHsl = hsl(getHslStringForLevel(1));
        this.targetColorHsl = hsl(getHslStringForLevel(1));

        this.generateNewTarget();
        
        this.gameState = 'playing';
        this.replayConfig = {
            difficulty: this.currentDifficulty,
            difficulties,
            colors: this.colors,
        };

        this.lastFrameTime = performance.now();
        // The animationFrame is already running, no need to start/stop it.

        if (this.onScoreUpdate) this.onScoreUpdate(this.score);
        if (this.onLevelUp) this.onLevelUp(this.level, true); // Pass true to indicate initial level
    }

    gameOver() {
        playFail();
        this.gameState = 'gameover';
        
        // No need to cancel animation frame, render loop continues.
        
        this.replayFrames.push({
            angle: this.angle,
            targetStartAngle: this.targetStartAngle,
            targetSize: this.targetSize,
            score: this.score,
            level: this.level, 
            targetColor: this.currentColorHsl.toString(),
            success: false,
            timestamp: performance.now(),
        });

        this.lastGameData = {
            score: this.score,
            level: this.level,
            difficulty: this.currentDifficulty,
            replayData: {
                frames: this.replayFrames,
                config: this.replayConfig,
            },
            timestamp: new Date().toISOString(),
        };

        if (this.onGameOver) this.onGameOver(this.lastGameData);
    }

    drawVisualizer() {
        const audioData = getAudioData();
        if (!audioData) return;

        const now = performance.now();

        // --- Create new pulses on beat ---
        let bass = 0;
        for (let i = 0; i < 5; i++) {
            bass += audioData[i];
        }
        bass /= 5;

        const pulseStrength = (bass / 255);

        // Throttle pulse creation to avoid visual clutter
        if (pulseStrength > 0.3 && now - this.lastPulseTime > 100) {
            this.pulses.push({
                startTime: now,
                strength: pulseStrength,
            });
            this.lastPulseTime = now;
        }

        // --- Draw and update existing pulses ---
        this.ctx.save();
        this.ctx.translate(this.size / 2, this.size / 2);
        
        const baseRadius = this.radius + this.lineWidth / 2;
        const maxPulseRadius = this.radius * 0.6; // Pulses radiate further
        const pulseLife = 600; // ms

        this.pulses = this.pulses.filter(pulse => {
            const age = now - pulse.startTime;
            if (age > pulseLife) return false;

            const lifePercent = age / pulseLife; // 0 to 1

            const currentRadius = baseRadius + (lifePercent * maxPulseRadius);
            const opacity = (1 - lifePercent) * pulse.strength * 0.5;

            if (opacity > 0.01) {
                this.ctx.beginPath();
                this.ctx.arc(0, 0, currentRadius, 0, Math.PI * 2);

                const pulseColor = this.currentColorHsl.copy({ opacity: opacity });
                
                // Create a soft-edged glow effect
                const gradient = this.ctx.createRadialGradient(
                    0, 0, currentRadius - this.lineWidth, // Inner radius of gradient
                    0, 0, currentRadius
                );
                
                gradient.addColorStop(0, 'rgba(0,0,0,0)');
                gradient.addColorStop(0.8, pulseColor.toString());
                gradient.addColorStop(1, 'rgba(0,0,0,0)');

                this.ctx.fillStyle = gradient;
                this.ctx.fill();
            }

            return true;
        });

        this.ctx.restore();
    }

    draw() {
        this.ctx.clearRect(0, 0, this.size, this.size);

        // Always draw the visualizer if audio is playing
        this.drawVisualizer();

        this.ctx.save();
        this.ctx.translate(this.size / 2, this.size / 2);

        // Draw track
        this.ctx.beginPath();
        this.ctx.arc(0, 0, this.radius, 0, Math.PI * 2);
        this.ctx.strokeStyle = this.colors.secondary;
        this.ctx.lineWidth = this.lineWidth;
        this.ctx.lineCap = 'butt';
        this.ctx.stroke();

        // Draw target zone
        if (this.targetSize > 0) {
            this.ctx.beginPath();
            this.ctx.arc(0, 0, this.radius, this.targetStartAngle, this.targetStartAngle + this.targetSize);
            this.ctx.strokeStyle = this.currentColorHsl.toString();
            this.ctx.lineWidth = this.lineWidth * 0.95;
            this.ctx.lineCap = 'round';
            this.ctx.stroke();
        }

        // Draw rotating line
        this.ctx.rotate(this.angle);
        this.ctx.beginPath();
        this.ctx.moveTo(this.radius - this.lineWidth / 2, 0);
        this.ctx.lineTo(this.radius + this.lineWidth / 2, 0);
        this.ctx.strokeStyle = this.colors.fail;
        this.ctx.lineWidth = this.lineWidth / 2.5;
        this.ctx.lineCap = 'butt';
        this.ctx.stroke();
        
        this.ctx.restore();
    }

    updateGameLogic(deltaTime, currentTime) {
        // Smooth color interpolation
        const lerpFactor = Math.min(deltaTime * 2.5, 1);
        this.currentColorHsl.h += (this.targetColorHsl.h - this.currentColorHsl.h) * lerpFactor;
        this.currentColorHsl.s += (this.targetColorHsl.s - this.currentColorHsl.s) * lerpFactor;
        this.currentColorHsl.l += (this.targetColorHsl.l - this.currentColorHsl.l) * lerpFactor;
        this.currentColorHsl.opacity += (this.targetColorHsl.opacity - this.currentColorHsl.opacity) * lerpFactor;

        this.angle += this.speed * this.direction * deltaTime;
        
        this.replayFrames.push({
            angle: this.angle,
            targetStartAngle: this.targetStartAngle,
            targetSize: this.targetSize,
            score: this.score,
            level: this.level,
            targetColor: this.currentColorHsl.toString(),
            timestamp: currentTime,
        });
    }

    renderLoop(currentTime) {
        if (!this.lastFrameTime) { // First frame initialization
            this.lastFrameTime = currentTime;
        }
        const deltaTime = (currentTime - this.lastFrameTime) / 1000;
        this.lastFrameTime = currentTime;

        if (this.gameState === 'playing') {
            this.updateGameLogic(deltaTime, currentTime);
        }

        this.draw();
        this.animationFrameId = requestAnimationFrame((t) => this.renderLoop(t));
    }

    handleTap() {
        if (this.gameState !== 'playing') return;
        
        const angleTolerance = Math.atan2(this.lineWidth / 2.5, this.radius);
        const inZone = isAngleInArc(this.angle, this.targetStartAngle - angleTolerance, this.targetSize + 2 * angleTolerance);

        if (inZone) {
            playSuccess();
            this.score++;
            
            this.tapsThisLevel++;
            if (this.tapsThisLevel >= this.tapsForNextLevel) {
                this.levelUp();
            }

            this.direction *= -1;
            this.speed *= 1.04;

            const lastFrame = this.replayFrames[this.replayFrames.length - 1];
            if (lastFrame) {
                lastFrame.success = true;
                lastFrame.newTarget = {
                    start: this.targetStartAngle,
                    size: difficulties[this.currentDifficulty].size
                };
            }

            this.generateNewTarget();
            
            if (this.onScoreUpdate) this.onScoreUpdate(this.score);
        } else {
            this.gameOver();
        }
    }

    levelUp() {
        this.targetColorHsl = hsl(getHslStringForLevel(this.level + 1));
        
        this.level++;
        this.tapsThisLevel = 0;
        this.tapsForNextLevel = this.level;

        if (this.onLevelUp) this.onLevelUp(this.level);
    }

    reset() {
        // No need to manage animationFrameId, it's always running.
        this.gameState = 'start';
        this.score = 0;
        this.level = 1;
        this.tapsThisLevel = 0;
        this.tapsForNextLevel = 1;
        this.currentColorHsl = hsl(getHslStringForLevel(1));
        this.targetSize = difficulties[this.currentDifficulty].size;
        this.targetStartAngle = Math.PI / 4;
        this.angle = -Math.PI / 2;
        this.resizeCanvas();
    }
}