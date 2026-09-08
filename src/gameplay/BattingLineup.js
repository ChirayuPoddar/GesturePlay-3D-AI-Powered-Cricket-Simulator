import EventBus from '../core/EventBus.js?v=86';

export default class BattingLineup {
    constructor() {
        this.players = [
            { name: "Rohit Sharma", runs: 0, balls: 0, status: "NOT OUT", order: 1 },
            { name: "Shubman Gill", runs: 0, balls: 0, status: "NOT OUT", order: 2 },
            { name: "Virat Kohli", runs: 0, balls: 0, status: "DID NOT BAT", order: 3 },
            { name: "KL Rahul", runs: 0, balls: 0, status: "DID NOT BAT", order: 4 },
            { name: "Rishabh Pant", runs: 0, balls: 0, status: "DID NOT BAT", order: 5 },
            { name: "Hardik Pandya", runs: 0, balls: 0, status: "DID NOT BAT", order: 6 },
            { name: "MS Dhoni", runs: 0, balls: 0, status: "DID NOT BAT", order: 7 },
            { name: "Ravindra Jadeja", runs: 0, balls: 0, status: "DID NOT BAT", order: 8 },
            { name: "Axar Patel", runs: 0, balls: 0, status: "DID NOT BAT", order: 9 },
            { name: "Jasprit Bumrah", runs: 0, balls: 0, status: "DID NOT BAT", order: 10 },
            { name: "Mohammed Siraj", runs: 0, balls: 0, status: "DID NOT BAT", order: 11 }
        ];

        this.strikerIndex = 0;
        this.nonStrikerIndex = 1;
    }

    initialize() {
        setTimeout(() => this.emitState(), 100);
    }

    getStriker() {
        return this.strikerIndex !== null ? this.players[this.strikerIndex] : null;
    }

    getNonStriker() {
        return this.nonStrikerIndex !== null ? this.players[this.nonStrikerIndex] : null;
    }

    getNextBatsman() {
        return this.players.find(p => p.status === "DID NOT BAT") || null;
    }

    addRuns(amount) {
        if (this.strikerIndex === null) return;
        
        const striker = this.players[this.strikerIndex];
        striker.runs += amount;
        striker.balls += 1;

        if (amount % 2 !== 0) {
            this.swapStrike();
        }

        this.emitState();
    }

    addDotBall() {
        if (this.strikerIndex === null) return;
        const striker = this.players[this.strikerIndex];
        striker.balls += 1;
        this.emitState();
    }

    swapStrike() {
        if (this.strikerIndex !== null && this.nonStrikerIndex !== null) {
            const temp = this.strikerIndex;
            this.strikerIndex = this.nonStrikerIndex;
            this.nonStrikerIndex = temp;
        }
    }

    endOfOverSwap() {
        this.swapStrike();
        this.emitState();
    }

    handleWicket() {
        if (this.strikerIndex === null) return null;

        const dismissedPlayer = this.players[this.strikerIndex];
        dismissedPlayer.status = "OUT";
        dismissedPlayer.balls += 1; // Count the wicket ball

        const nextBatsmanIndex = this.players.findIndex(p => p.status === "DID NOT BAT");
        
        if (nextBatsmanIndex !== -1) {
            this.players[nextBatsmanIndex].status = "NOT OUT";
            this.strikerIndex = nextBatsmanIndex;
        } else {
            // All out
            this.strikerIndex = null;
        }

        this.emitState();
        return { dismissed: dismissedPlayer, nextIn: this.getStriker() };
    }

    emitState() {
        EventBus.emit(EventBus.GAME_EVENTS.BATTING_STATE_UPDATED, {
            striker: this.getStriker(),
            nonStriker: this.getNonStriker(),
            nextBatsman: this.getNextBatsman(),
            lineup: this.players
        });
    }

    reset() {
        this.players.forEach(p => {
            p.runs = 0;
            p.balls = 0;
            p.status = "DID NOT BAT";
        });
        
        this.players[0].status = "NOT OUT";
        this.players[1].status = "NOT OUT";
        this.strikerIndex = 0;
        this.nonStrikerIndex = 1;
        
        this.emitState();
    }
}
