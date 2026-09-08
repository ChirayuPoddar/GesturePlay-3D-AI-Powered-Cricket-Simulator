import EventBus from '../../core/EventBus.js?v=86';
import ShotClassifier from '../../gameplay/ShotClassifier.js?v=86';

export default class BallCollision {
    static checkBat(ball) {
        if (!ball.targetHandGroup || ball.hasHitHandOrStumps) return;

        const handPos = ball.targetHandGroup.position;
        const distX = Math.abs(ball.position.x - handPos.x);
        const distY = Math.abs(ball.position.y - handPos.y);
        const distZ = Math.abs(ball.position.z - handPos.z);

        if (distX < 1.8 && distY < 1.8 && distZ < 2.5) {
            ball.hasHitHandOrStumps = true;
            ball.contactPosition = ball.position.clone();

            // Record contact moment as peak swing time and speed
            ball.peakSwingTime = Date.now();
            ball.peakSwingSpeed = Math.max(ball.peakSwingSpeed, ball.targetHandGroup.swingSpeed ?? 0);

            const swing = Math.max(0, Math.min(1, ball.targetHandGroup.swingSpeed ?? 0.4));
            const handVX = ball.targetHandGroup.swingVX ?? 0;
            const handVY = ball.targetHandGroup.swingVY ?? 0;

            const normOffX = distX / 1.8;
            const normOffY = distY / 1.8;
            const edgeness = Math.sqrt(normOffX * normOffX + normOffY * normOffY) * 0.6;
            const isEdge = edgeness > 0.60;
            const isThickEdge = edgeness > 0.85;

            const edgeSideSign = (ball.position.x - handPos.x) >= 0 ? 1 : -1;

            let newVX, newVY_ball, newVZ;
            let timing, quality;

            if (isEdge) {
                const edgePower = 0.55 + (1.0 - edgeness) * 0.4;

                if (isThickEdge) {
                    newVX = edgeSideSign * (12 + Math.random() * 12);
                    newVZ = (Math.random() > 0.45 ? -1 : 1) * (6 + Math.random() * 8);
                    newVY_ball = 3.5 + Math.random() * 4;
                } else {
                    newVX = edgeSideSign * (6 + Math.random() * 9) + handVX * 0.8;
                    newVZ = (Math.random() > 0.35 ? 1 : -1) * (4 + Math.random() * 7);
                    newVY_ball = 4 + Math.random() * 5;
                }

                newVX *= edgePower;
                newVZ *= edgePower;
                newVY_ball *= (0.6 + edgePower * 0.4);

                timing = 'edge';
                quality = 0.2 + (1 - edgeness) * 0.3;
            } else {
                // TRUE 3D VECTOR PHYSICS (FROM HAND SWING PIPELINE)
                const shotVector = ball.targetHandGroup.shotVector || new BABYLON.Vector3(0, 0, -1);
                
                let dirX = shotVector.x;
                let dirZ = shotVector.z;
                
                // Add a very slight bat-angle deflection (so perfectly stationary hits don't go perfectly straight forever)
                dirX += (ball.position.x - handPos.x) * 0.2;
                
                let mag = Math.sqrt(dirX * dirX + dirZ * dirZ);
                if (mag > 0) {
                    dirX /= mag;
                    dirZ /= mag;
                } else {
                    dirX = 0;
                    dirZ = -1;
                }

                let launchSpeed = 0;
                
                // Vertical lift is influenced by the swing power and randomness (for realism)
                let loftFactor = swing;

                if (swing < 0.12) {
                    newVY_ball = 1.0 + Math.random() * 0.5 + loftFactor * 0.2;
                    launchSpeed = 4 + swing * 10;
                    timing = 'defensive'; quality = 0.20 + swing;
                } else if (swing < 0.32) {
                    const t = (swing - 0.12) / 0.20;
                    newVY_ball = 1.2 + t * 1.0 + loftFactor * 0.5;
                    launchSpeed = 10 + t * 10;
                    timing = 'good'; quality = 0.45 + t * 0.18;
                } else if (swing < 0.65) {
                    // 2-Run / 3-Run territory
                    const t = (swing - 0.32) / 0.33;
                    newVY_ball = 1.8 + t * 2.0 + loftFactor * 0.8;
                    launchSpeed = 22 + t * 10;
                    timing = 'good'; quality = 0.60 + t * 0.20;
                } else {
                    // Boundary 4s and 6s territory
                    const t = (swing - 0.65) / 0.35;
                    newVY_ball = 4.0 + t * 4.0 + loftFactor * 1.2;
                    launchSpeed = 32 + t * 15;
                    timing = 'perfect'; quality = 0.80 + t * 0.15;
                }
                
                // Ensure the ball doesn't get spiked straight into the ground unnaturally
                newVY_ball = Math.max(0.5, newVY_ball);

                newVX = dirX * launchSpeed;
                newVZ = dirZ * launchSpeed;
            }

            ball.velocity.x = newVX;
            ball.velocity.y = newVY_ball;
            ball.velocity.z = newVZ;

            const classifier = window.shotClassifier || new ShotClassifier();
            const shotClass = classifier.classify({
                velocity: ball.velocity,
                position: ball.position,
                handPosition: handPos,
                timing: timing
            }, {
                position: ball.position,
                velocity: ball.velocity
            });

            EventBus.emit(EventBus.GAME_EVENTS.SHOT_PLAYED, {
                shotType: shotClass.shotType,
                power: shotClass.power,
                direction: shotClass.direction,
                timing,
                quality,
                swingSpeed: swing,
                edgeness,
                position: ball.position.clone(),
                velocity: ball.velocity.clone()
            });

            if (ball.cameraModule) ball.cameraModule.startTracking();
        }
    }
}
