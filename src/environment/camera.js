// src/environment/camera.js
import EventBus from '../core/EventBus.js?v=86';

export default class EnvironmentCamera {
    constructor(scene, canvas) {
        this.scene = scene;
        this.canvas = canvas;
        this.camera = null;

        // Camera positioning configurations (Z = 7.5 is exactly in front of stumps at Z = 8.2)
        this.defaultPosition = new BABYLON.Vector3(0, 1.4, 7.5);
        this.defaultTarget = new BABYLON.Vector3(0, 0.8, -10);

        this.targetBallMesh = null;
        this.isTrackingBall = false;
        this.trackingSmoothness = 0.08; // Interpolation speed (LERP)
        this.handGroup = null;

        this.cameraMode = 'NORMAL';
        this.defaultFov = 0.8;
        this.targetFov = 0.8;
    }

    setup() {
        this.createCamera();
        this.positionCamera();
        this.attachControls();
        this.setupEventListeners();
        this.registerDynamicTrackingLoop();

        return this.camera;
    }

    createCamera() {
        this.camera = new BABYLON.FreeCamera("mainViewportCamera", this.defaultPosition.clone(), this.scene);
    }

    positionCamera() {
        this.camera.position.copyFrom(this.defaultPosition);
        this.camera.setTarget(this.defaultTarget.clone());
    }

    attachControls() {
        this.camera.attachControl(this.canvas, true);

        this.camera.keysUp = [];
        this.camera.keysDown = [];
        this.camera.keysLeft = [];
        this.camera.keysRight = [];
    }

    setupEventListeners() {
        EventBus.on(EventBus.GAME_EVENTS.SHOT_PLAYED, (data) => {
            if (!data || !data.velocity) return;
            const vy = data.velocity.y;
            const vz = Math.abs(data.velocity.z);
            const swing = data.swingSpeed || 0;

            if (vy > 5.5 || swing >= 0.84) {
                // High aerial loft -> Cinematic SIX Sky-cam Mode
                this.cameraMode = 'CINEMATIC_SIX';
                this.targetFov = 0.52; // Dramatic cinematic zoom
            } else if (vy < 3.5 && vz > 16.0) {
                // Piercing ground drive -> Cinematic FOUR Grass-Cam Mode
                this.cameraMode = 'CINEMATIC_FOUR';
                this.targetFov = 0.65;
            } else {
                this.cameraMode = 'NORMAL';
                this.targetFov = 0.8;
            }
        });

        EventBus.on(EventBus.GAME_EVENTS.BOUNDARY_SIX, () => {
            if (this.camera) {
                this.targetFov = 0.45;
            }
        });

        EventBus.on(EventBus.GAME_EVENTS.BOUNDARY_FOUR, () => {
            if (this.camera) {
                this.targetFov = 0.58;
            }
        });
    }

    setHandGroup(handGroup) {
        this.handGroup = handGroup;
        if (this.camera) {
            this.camera.parent = null;
            this.camera.position.copyFrom(this.defaultPosition);
            this.camera.setTarget(this.defaultTarget.clone());
        }
    }

    setBallReference(ballMesh) {
        this.targetBallMesh = ballMesh;
    }

    startTracking() {
        this.isTrackingBall = true;
    }

    resetToStance() {
        this.isTrackingBall = false;
        this.cameraMode = 'NORMAL';
        this.targetFov = 0.8;
        if (this.camera) {
            this.camera.parent = null;
            this.camera.fov = this.defaultFov;
            this.camera.position.copyFrom(this.defaultPosition);
            this.camera.setTarget(this.defaultTarget.clone());
        }
    }

    registerDynamicTrackingLoop() {
        this.scene.onBeforeRenderObservable.add(() => {
            if (this.scene.activeCamera !== this.camera) return;
            if (!this.isTrackingBall || !this.targetBallMesh) return;

            const ballPos = this.targetBallMesh.position;

            // Smoothly interpolate FOV for cinematic lens effect
            if (Math.abs(this.camera.fov - this.targetFov) > 0.001) {
                this.camera.fov = BABYLON.Scalar.Lerp(this.camera.fov, this.targetFov, 0.05);
            }

            let desiredCameraPos;
            let smoothness = this.trackingSmoothness;

            if (this.cameraMode === 'CINEMATIC_SIX') {
                // BROADCAST SKY-CAM: High stadium elevation tracking ball arc soaring over crowd
                desiredCameraPos = new BABYLON.Vector3(
                    ballPos.x * 0.35,
                    Math.max(7.5, ballPos.y * 1.15 + 3.8),
                    ballPos.z - 11.5
                );
                smoothness = 0.06;
            } else if (this.cameraMode === 'CINEMATIC_FOUR') {
                // LOW GRASS-CAM: Low trailing angle along grass watching ball smash boundary rope
                desiredCameraPos = new BABYLON.Vector3(
                    ballPos.x * 0.65,
                    Math.max(0.7, ballPos.y + 0.6),
                    ballPos.z - 6.5
                );
                smoothness = 0.10;
            } else {
                // Standard broadcast view
                desiredCameraPos = new BABYLON.Vector3(
                    ballPos.x * 0.5,
                    Math.max(3.0, ballPos.y + 2.5),
                    ballPos.z - 5.5
                );
            }

            // Interpolate position smoothly
            this.camera.position = BABYLON.Vector3.Lerp(this.camera.position, desiredCameraPos, smoothness);

            // Keep focal lens locked onto the ball
            this.camera.setTarget(ballPos);
        });
    }

    enableFreeRoam(enable) {
        if (enable) {
            if (!this.freeRoamCamera) {
                this.freeRoamCamera = new BABYLON.FreeCamera("freeRoamCamera", this.camera.position.clone(), this.scene);
                
                this.freeRoamCamera.inputs.clear();
                this.freeRoamCamera.inputs.addKeyboard();
                this.freeRoamCamera.inputs.addMouse();

                this.freeRoamCamera.keysUp = [38, 87];
                this.freeRoamCamera.keysDown = [40, 83];
                this.freeRoamCamera.keysLeft = [37, 65];
                this.freeRoamCamera.keysRight = [39, 68];
                this.freeRoamCamera.keysUpward = [69];
                this.freeRoamCamera.keysDownward = [81];
                
                this.freeRoamCamera.speed = 2.0;
                this.freeRoamCamera.angularSensibility = 1000;
            }

            this.freeRoamCamera.position.copyFrom(this.camera.position);
            this.freeRoamCamera.setTarget(this.camera.getTarget().clone());

            this.camera.detachControl(this.canvas);
            this.scene.activeCamera = this.freeRoamCamera;
            this.freeRoamCamera.attachControl(this.canvas, true);
        } else {
            if (this.freeRoamCamera) {
                this.freeRoamCamera.detachControl(this.canvas);
            }
            this.scene.activeCamera = this.camera;
            this.camera.attachControl(this.canvas, true);
        }
    }
}