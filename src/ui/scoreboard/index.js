import EventBus from '../../core/EventBus.js?v=86';
import { createDOMElements } from './elements.js?v=86';
import { showOverSummary } from './overSummary.js?v=86';
import { showTimingMeter } from './timingMeter.js?v=86';
import BattingLineup from '../../gameplay/BattingLineup.js?v=86';

export default class GameUI {
    constructor() {
        this.runs = 0;
        this.wickets = 0;
        this.totalBalls = 0;
        this.fours = 0;
        this.sixes = 0;
        this.dotBalls = 0;
        this.currentOverBalls = [];

        this.battingLineup = new BattingLineup();

        this.scoreContainer = null;
        this.alertContainer = null;
        this.statsContainer = null;
        this.overSummaryContainer = null;
        this.timingMeterContainer = null;
        
        // New Containers for Batting Lineup
        this.wicketNotificationContainer = null;
        this.battingScorecardContainer = null;

        this.gameStartTime = null;
        this.overTimer = null;
        this.deliveryTimer = null;
    }

    setup(onToggleMode) {
        createDOMElements(this, onToggleMode);
        this.battingLineup.initialize();
        this.gameStartTime = Date.now();
        this.updateDisplay();
        this.setupEventListeners();
    }

    setupEventListeners() {
        EventBus.on(EventBus.GAME_EVENTS.SHOT_PLAYED, (data) => {});
        EventBus.on(EventBus.GAME_EVENTS.BOUNDARY_FOUR, (data) => {});
        EventBus.on(EventBus.GAME_EVENTS.BOUNDARY_SIX, (data) => {});
        EventBus.on(EventBus.GAME_EVENTS.RUNS_SCORED, (data) => {});
        EventBus.on(EventBus.GAME_EVENTS.WICKET_DOWN, (data) => {});
        EventBus.on(EventBus.GAME_EVENTS.BATTING_STATE_UPDATED, () => this.updateDisplay());
    }

    addRuns(amount) {
        if (window.gamePaused) return;

        this.runs += amount;
        this.totalBalls += 1;

        if (amount === 6) {
            this.sixes += 1;
        } else if (amount === 4) {
            this.fours += 1;
        } else if (amount === 0) {
            this.dotBalls += 1;
        }

        this.currentOverBalls.push(amount);
        
        // Delegate to BattingLineup
        this.battingLineup.addRuns(amount);
        
        this.updateDisplay();
        this.checkOverEnd();
    }

    registerWicket() {
        if (window.gamePaused) return;

        this.wickets += 1;
        this.totalBalls += 1;

        this.currentOverBalls.push('W');
        
        // Delegate to BattingLineup
        const wicketResult = this.battingLineup.handleWicket();
        if (wicketResult && wicketResult.dismissed) {
            this.showWicketNotification(wicketResult.dismissed.name, wicketResult.nextIn ? wicketResult.nextIn.name : "None");
        }

        this.updateDisplay();
        this.checkOverEnd();
    }

    incrementBall() {
        if (window.gamePaused) return;
        this.totalBalls += 1;
        this.dotBalls += 1;

        this.currentOverBalls.push(0);
        
        // Delegate to BattingLineup
        this.battingLineup.addDotBall();

        this.updateDisplay();
        this.checkOverEnd();
    }

    checkOverEnd() {
        if (this.totalBalls > 0 && this.totalBalls % 6 === 0) {
            this.battingLineup.endOfOverSwap();
            setTimeout(() => { this.showOverSummary(); }, 800);
        }
    }

    showWicketNotification(outPlayerName, nextPlayerName) {
        if (!this.wicketNotificationContainer) return;
        
        this.wicketNotificationContainer.innerHTML = `
            <div style="font-size: 32px; color: #ff3333; margin-bottom: 10px;">⚡ WICKET!</div>
            <div style="font-size: 48px; margin-bottom: 20px;">${outPlayerName} OUT</div>
            <div style="font-size: 24px; color: #8cd6ff;">🏏 ${nextPlayerName !== "None" ? nextPlayerName + ' walks in' : 'Innings Over'}</div>
        `;
        
        this.wicketNotificationContainer.style.opacity = "1";
        this.wicketNotificationContainer.style.transform = "translate(-50%, -50%) scale(1.1)";

        setTimeout(() => {
            this.wicketNotificationContainer.style.opacity = "0";
            this.wicketNotificationContainer.style.transform = "translate(-50%, -50%) scale(1.0)";
        }, 3000);
    }

    showOverSummary() {
        showOverSummary(this);
    }

    showTimingMeter(timingDiff, timingText, noSwing = false, outcomeText = "", outcomeColor = "#ffffff", contactPos = null, finalPos = null) {
        showTimingMeter(this, timingDiff, timingText, noSwing, outcomeText, outcomeColor, contactPos, finalPos);
    }

    hideTimingMeter() {
        if (this.timingMeterContainer) {
            this.timingMeterContainer.style.display = "none";
        }
        if (this.deliveryTimer) {
            clearInterval(this.deliveryTimer);
            this.deliveryTimer = null;
        }
    }

    updateDisplay() {
        const completedOvers = Math.floor(this.totalBalls / 6);
        const remainingBalls = this.totalBalls % 6;
        const strikeRate = this.totalBalls > 0 ? ((this.runs / this.totalBalls) * 100).toFixed(1) : 0;

        const striker = this.battingLineup.getStriker();
        const nonStriker = this.battingLineup.getNonStriker();
        
        const strikerName = striker ? striker.name : "";
        const strikerScore = striker ? `${striker.runs} (${striker.balls})` : "";
        const nonStrikerName = nonStriker ? nonStriker.name : "";
        const nonStrikerScore = nonStriker ? `${nonStriker.runs} (${nonStriker.balls})` : "";
        
        const runRate = this.totalBalls > 0 ? ((this.runs / this.totalBalls) * 6).toFixed(2) : '0.00';

        if (this.scoreContainer) {
            this.scoreContainer.innerHTML = `
                <div style="display: flex; flex-direction: column; justify-content: center; width: 25%; padding-left: 20px;">
                    <div style="font-size: 12px; color: #FFD700; font-weight: bold; text-transform: uppercase; letter-spacing: 2px; margin-bottom: 2px;">INDIA</div>
                    <div style="font-size: 38px; font-weight: 900; line-height: 1;">${this.runs}<span style="font-size: 24px; color: #ff3333;">-${this.wickets}</span></div>
                    <div style="font-size: 14px; color: #8cd6ff;">Overs: ${completedOvers}.${remainingBalls}</div>
                </div>
                
                <div style="display: flex; width: 50%; border-left: 2px solid rgba(255,255,255,0.2); border-right: 2px solid rgba(255,255,255,0.2); padding: 0 20px;">
                    <div style="width: 60%; display: flex; flex-direction: column; justify-content: center;">
                        <div style="display: flex; justify-content: space-between; font-size: 16px; margin-bottom: 4px;">
                            <span style="font-weight: bold; color: #00ff00;">▶ ${strikerName}</span>
                            <span style="font-weight: bold;">${strikerScore}</span>
                        </div>
                        <div style="display: flex; justify-content: space-between; font-size: 14px; color: #aaa;">
                            <span>${nonStrikerName}</span>
                            <span>${nonStrikerScore}</span>
                        </div>
                    </div>
                    <div style="width: 40%; display: flex; flex-direction: column; justify-content: center; align-items: flex-end; padding-left: 20px;">
                        <div style="font-size: 12px; color: #aaa; text-transform: uppercase;">Run Rate</div>
                        <div style="font-size: 24px; font-weight: bold; color: #fff;">${runRate}</div>
                    </div>
                </div>

                <div style="display: flex; width: 25%; justify-content: center; align-items: center; padding: 0 10px;">
                    <div style="display: flex; gap: 6px;">
                        ${this.currentOverBalls.slice(-6).map(ball => {
                            let bg = ball === 'W' ? '#ff3333' : ball === 6 ? '#2196F3' : ball === 4 ? '#4CAF50' : ball === 0 ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.3)';
                            let col = ball === 0 ? '#aaa' : '#fff';
                            return `<div style="width: 28px; height: 28px; border-radius: 50%; background: ${bg}; color: ${col}; display: flex; justify-content: center; align-items: center; font-weight: bold; font-size: 14px; box-shadow: 0 2px 5px rgba(0,0,0,0.3);">${ball}</div>`;
                        }).join('')}
                    </div>
                </div>
            `;
        }

        if (this.statsContainer) {
            this.statsContainer.innerHTML = `
                <div style="font-size: 12px; font-weight: bold; margin-bottom: 6px;">📊 Match Statistics</div>
                <div>4️⃣ Fours: ${this.fours} | 6️⃣ Sixes: ${this.sixes}</div>
                <div>⚪ Dots: ${this.dotBalls} | 📍 Balls: ${this.totalBalls}</div>
            `;
        }

        // Update Full Scorecard if it exists
        if (this.battingScorecardContainer) {
            let scorecardHTML = `<div style="font-size: 16px; font-weight: bold; margin-bottom: 10px; border-bottom: 1px solid rgba(255,255,255,0.2); padding-bottom: 5px;">BATTING SCORECARD</div>`;
            
            this.battingLineup.players.forEach(p => {
                let statusColor = "#aaa";
                let statsStr = "—";
                
                if (p.status === "NOT OUT") {
                    statusColor = "#00ff00";
                    statsStr = `${p.runs} (${p.balls})`;
                } else if (p.status === "OUT") {
                    statusColor = "#ff3333";
                    statsStr = `${p.runs} (${p.balls})`;
                }

                scorecardHTML += `
                    <div style="display: flex; justify-content: space-between; margin-bottom: 4px; font-size: 13px;">
                        <span style="width: 130px; color: ${p.status === 'NOT OUT' ? '#fff' : '#aaa'}">${p.order}. ${p.name}</span>
                        <span style="width: 50px; text-align: center;">${statsStr}</span>
                        <span style="width: 90px; text-align: right; color: ${statusColor}; font-size: 11px;">${p.status}</span>
                    </div>
                `;
            });
            this.battingScorecardContainer.innerHTML = scorecardHTML;
        }
    }

    resetGame() {
        this.runs = 0;
        this.wickets = 0;
        this.totalBalls = 0;
        this.fours = 0;
        this.sixes = 0;
        this.dotBalls = 0;
        this.currentOverBalls = [];
        this.battingLineup.reset();
        
        if (this.overSummaryContainer) {
            this.overSummaryContainer.style.display = "none";
        }
        if (this.overTimer) {
            clearInterval(this.overTimer);
            this.overTimer = null;
        }
        this.gameStartTime = Date.now();
        this.showAnnouncement("GAME RESET! 🎮", "#00FF00");
        this.updateDisplay();
    }

    triggerAlert(message, color) {
        this.alertContainer.innerHTML = message;
        this.alertContainer.style.color = color;
        this.alertContainer.style.opacity = "1";
        this.alertContainer.style.transform = "translate(-50%, -50%) scale(1.1)";

        setTimeout(() => {
            this.alertContainer.style.opacity = "0";
            this.alertContainer.style.transform = "translate(-50%, -50%) scale(1.0)";
        }, 1800);
    }

    showAnnouncement(text, color) {
        if (!this.alertContainer) return;

        this.alertContainer.innerText = text;
        this.alertContainer.style.color = color;
        this.alertContainer.style.opacity = "1";
        this.alertContainer.style.transform = "translate(-50%, -50%) scale(1.2)";

        setTimeout(() => {
            this.alertContainer.style.opacity = "0";
            this.alertContainer.style.transform = "translate(-50%, -50%) scale(1.0)";
        }, 2000);
    }
}
