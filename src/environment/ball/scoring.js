import EventBus from '../../core/EventBus.js?v=86';
import { BALL_DIAMETER, BOUNDARY_RADIUS } from './constants.js?v=86';

export default class BallScoring {
    static checkWicketsAndScoring(ball) {
        const ballRadius = BALL_DIAMETER / 2;

        // 1. Wicket Collision Checks (BOWLED)
        if (ball.targetWicketsModule && !ball.targetWicketsModule.isSmashed && !ball.hasHitHandOrStumps) {
            const wicketZ = ball.targetWicketsModule.Z_POSITION;
            const wicketHeight = ball.targetWicketsModule.STUMP_HEIGHT;

            if (Math.abs(ball.position.z - wicketZ) < 0.15 &&
                ball.position.y < wicketHeight &&
                Math.abs(ball.position.x) < 0.12) {

                ball.hasHitHandOrStumps = true;
                ball.boundaryRegistered = true; // Mark finished so 0 runs scored
                ball.targetWicketsModule.triggerBowled();
                ball.velocity.set(0, 1.5, 3.0);

                EventBus.emit(EventBus.GAME_EVENTS.WICKET_DOWN, {
                    dismissalType: 'bowled',
                    position: ball.position.clone()
                });

                if (ball.uiModule) {
                    const { timingDiff, timingText, noSwing } = ball.getTimingData();
                    ball.uiModule.registerWicket(); // 0 runs added
                    ball.uiModule.showTimingMeter(timingDiff, timingText, noSwing, "BOWLED! OUT! 🛑", "#FF3333");
                }

                setTimeout(() => { ball.resetDelivery(true); }, 2000);
                return true;
            }
        }

        // 2. LIVE BOUNDARY ROPE DETECTION (FOUR & SIX)
        if (ball.hasHitHandOrStumps && !ball.boundaryRegistered && !(ball.targetWicketsModule && ball.targetWicketsModule.isSmashed)) {
            const dz = ball.position.z - (-1.86);
            const distanceFromCenter = Math.sqrt(ball.position.x * ball.position.x + dz * dz);

            if (distanceFromCenter >= BOUNDARY_RADIUS) {
                ball.boundaryRegistered = true;

                const { timingDiff, timingText, noSwing } = ball.getTimingData();

                if (ball.hasHitGroundAfterStroke) {
                    EventBus.emit(EventBus.GAME_EVENTS.BOUNDARY_FOUR, {
                        position: ball.position.clone(),
                        distance: distanceFromCenter
                    });
                    if (ball.uiModule) {
                        ball.uiModule.addRuns(4);
                        ball.uiModule.showTimingMeter(timingDiff, timingText, noSwing, "FOUR! 🏏", "#33CCFF", ball.contactPosition, ball.position);
                    }
                } else {
                    EventBus.emit(EventBus.GAME_EVENTS.BOUNDARY_SIX, {
                        position: ball.position.clone(),
                        distance: distanceFromCenter,
                        airborneDistance: Math.sqrt(ball.position.x * ball.position.x + ball.position.z * ball.position.z + ball.position.y * ball.position.y)
                    });
                    if (ball.uiModule) {
                        ball.uiModule.addRuns(6);
                        ball.uiModule.showTimingMeter(timingDiff, timingText, noSwing, "SIX! ⚡", "#33FF33", ball.contactPosition, ball.position);
                    }
                }

                setTimeout(() => { ball.resetDelivery(true); }, 1200);
                return true;
            }
        }

        // 3. IN-FIELD RUN SCORING & DISMISSAL RESETS
        if (ball.hasHitHandOrStumps && !(ball.targetWicketsModule && ball.targetWicketsModule.isSmashed)) {
            const isRollingOnGround = ball.position.y <= ballRadius + 0.1 && Math.abs(ball.velocity.y) < 0.5;
            const hSpeed = Math.sqrt(ball.velocity.x * ball.velocity.x + ball.velocity.z * ball.velocity.z);
            const outOfPlay = isRollingOnGround && hSpeed < 0.25;

            if (!ball.boundaryRegistered && outOfPlay) {
                ball.boundaryRegistered = true;

                const travelDist = ball.contactPosition ? Math.sqrt(
                    Math.pow(ball.position.x - ball.contactPosition.x, 2) +
                    Math.pow(ball.position.z - ball.contactPosition.z, 2)
                ) : Math.sqrt(
                    ball.position.x * ball.position.x +
                    Math.pow(ball.position.z - (-1.86), 2)
                );

                const dz = ball.position.z - (-1.86);
                const distanceFromCenter = Math.sqrt(ball.position.x * ball.position.x + dz * dz);

                // Distance & Position Rules:
                // - Pitch / Near Batsman -> 0 runs
                // - Inside inner circle -> 1 run
                // - Outside inner circle -> 2 runs
                // - Near boundary -> 3 runs
                // Pitch Area check: pitch length -12.5 to +8.5, width X -1.6 to +1.6
                const isOnPitch = (Math.abs(ball.position.x) <= 1.6 && ball.position.z >= -12.5 && ball.position.z <= 8.5);
                // 5m radius around batsman
                const isWithin5mRadius = travelDist <= 5.0;
                // Behind stumps / Wicketkeeper area (Z >= 7.8)
                const isBehindStumps = (ball.position.z >= 7.8);

                let runsScored = 0;
                let outcomeText = "DOT BALL";
                let outcomeColor = "#888888";

                if (isOnPitch || isWithin5mRadius || isBehindStumps) {
                    // 0 runs if ball stops on pitch, within 5m radius of batsman, or behind stumps near keeper
                    runsScored = 0;
                    outcomeText = "DOT BALL";
                    outcomeColor = "#888888";
                } else if (distanceFromCenter < 22.0 || travelDist < 16.0) {
                    // 1 run if inside inner circle (out of 5m radius of batsman)
                    runsScored = 1;
                    outcomeText = "1 RUN 🏃";
                    outcomeColor = "#33FF99";
                } else if (distanceFromCenter < 31.0 && travelDist < 27.0) {
                    // 2 runs if ball goes out of inner circle boundary
                    runsScored = 2;
                    outcomeText = "2 RUNS! 🏃🏃";
                    outcomeColor = "#33CCFF";
                } else {
                    // 3 runs if ball stops near the outer boundary rope
                    runsScored = 3;
                    outcomeText = "3 RUNS! 🏃⚡";
                    outcomeColor = "#FFAA00";
                }

                EventBus.emit(EventBus.GAME_EVENTS.RUNS_SCORED, {
                    runs: runsScored,
                    position: ball.position.clone(),
                    distance: travelDist
                });

                if (ball.uiModule) {
                    const { timingDiff, timingText, noSwing } = ball.getTimingData();
                    ball.uiModule.addRuns(runsScored);
                    ball.uiModule.showTimingMeter(timingDiff, timingText, noSwing, outcomeText, outcomeColor, ball.contactPosition, ball.position);
                }

                setTimeout(() => { ball.resetDelivery(true); }, 1500);
                return true;
            }
        } else if (!ball.hasHitHandOrStumps && !ball.boundaryRegistered && (ball.position.z > 12 || ball.position.z < -45)) {
            ball.boundaryRegistered = true;
            if (ball.uiModule) {
                const { timingDiff, timingText, noSwing } = ball.getTimingData();
                ball.uiModule.incrementBall();
                ball.uiModule.showTimingMeter(timingDiff, timingText, noSwing, "DOT BALL", "#888888");
            }
            setTimeout(() => { ball.resetDelivery(true); }, 1500);
            return true;
        }

        return false;
    }
}
