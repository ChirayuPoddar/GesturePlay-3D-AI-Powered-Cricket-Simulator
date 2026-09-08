class MultiShadowGeneratorWrapper {
    constructor(primaryGenerator, additionalGenerators = []) {
        this.primaryGenerator = primaryGenerator;
        this.generators = [primaryGenerator, ...additionalGenerators];
    }

    addShadowCaster(mesh, descents = true) {
        this.generators.forEach(gen => {
            if (gen && gen.addShadowCaster) {
                gen.addShadowCaster(mesh, descents);
            }
        });
        return this;
    }

    removeShadowCaster(mesh) {
        this.generators.forEach(gen => {
            if (gen && gen.removeShadowCaster) {
                gen.removeShadowCaster(mesh);
            }
        });
        return this;
    }

    get useExponentialShadowMap() { return this.primaryGenerator.useExponentialShadowMap; }
    set useExponentialShadowMap(val) { this.generators.forEach(g => g.useExponentialShadowMap = val); }

    get useBlurExponentialShadowMap() { return this.primaryGenerator.useBlurExponentialShadowMap; }
    set useBlurExponentialShadowMap(val) { this.generators.forEach(g => g.useBlurExponentialShadowMap = val); }

    get bias() { return this.primaryGenerator.bias; }
    set bias(val) { this.generators.forEach(g => g.bias = val); }

    get normalBias() { return this.primaryGenerator.normalBias; }
    set normalBias(val) { this.generators.forEach(g => g.normalBias = val); }
}

export default class EnvironmentLights {
    constructor(scene) {
        this.scene = scene;
        this.ambientLight = null;
        this.sunLight = null;
        this.groundLight = null; // Dedicated light to illuminate the ground and players
        this.shadowGenerator = null;
        this.floodlights = [];
        this.floodlightShadows = [];
        this.glowMeshes = [];
    }

    setup() {
        this.createAmbientLight();
        this.createSunLight();
        this.createGroundLight();
        this.createNightFloodlights();
        this.createGlowMeshes();

        // Ensure all materials (including asynchronously loaded ones) can process enough lights
        this.scene.materials.forEach(mat => {
            mat.maxSimultaneousLights = 10;
        });
        this.scene.onNewMaterialAddedObservable.add((mat) => {
            mat.maxSimultaneousLights = 10;
        });

        // Enable ACES Tone Mapping and Color Processing for high saturation, contrast, and brightness realism
        this.scene.imageProcessingConfiguration.toneMappingEnabled = true;
        this.scene.imageProcessingConfiguration.toneMappingType = BABYLON.ImageProcessingConfiguration.TONEMAPPING_ACES;
        this.scene.imageProcessingConfiguration.contrast = 1.18;
        this.scene.imageProcessingConfiguration.exposure = 1.15;

        const sunSG = this.createShadows();
        this.shadowGenerator = new MultiShadowGeneratorWrapper(sunSG, this.floodlightShadows);

        return {
            ambientLight: this.ambientLight,
            sunLight: this.sunLight,
            groundLight: this.groundLight,
            shadowGenerator: this.shadowGenerator
        };
    }

    createAmbientLight() {
        this.ambientLight = new BABYLON.HemisphericLight("stadiumAmbient", new BABYLON.Vector3(0, 1, 0), this.scene);
        this.ambientLight.diffuse = new BABYLON.Color3(0.8, 0.9, 1.0); // Rich sky-blue skylight
        this.ambientLight.groundColor = new BABYLON.Color3(0.2, 0.35, 0.18); // Saturated grass bounce green
        this.ambientLight.intensity = 1.2;
    }

    createSunLight() {
        this.sunLight = new BABYLON.DirectionalLight("stadiumSun", new BABYLON.Vector3(-1, -2, -1), this.scene);
        this.sunLight.position = new BABYLON.Vector3(100, 200, 100); // Pulled back for clean shadow bounds wrapping
        this.sunLight.diffuse = new BABYLON.Color3(1.0, 0.96, 0.86); // Warm golden sun hue
        this.sunLight.specular = new BABYLON.Color3(1.0, 0.96, 0.86);
        this.sunLight.intensity = 3.6;

        // Configure tight orthographic shadow projection window (focused strictly on play field area)
        this.sunLight.autoUpdateExtends = false;
        this.sunLight.shadowMinZ = 10;
        this.sunLight.shadowMaxZ = 450;
        this.sunLight.orthoLeft = -65;
        this.sunLight.orthoRight = 65;
        this.sunLight.orthoTop = 65;
        this.sunLight.orthoBottom = -65;
    }

    createGroundLight() {
        // Ground-level fill light to illuminate players' bodies and keep ground details bright
        this.groundLight = new BABYLON.HemisphericLight("stadiumGroundLight", new BABYLON.Vector3(0, 1, 0), this.scene);
        this.groundLight.diffuse = new BABYLON.Color3(0.95, 0.95, 0.9); // Warm neutral white
        this.groundLight.groundColor = new BABYLON.Color3(0.15, 0.28, 0.12); // Grass green bounce reflection
        this.groundLight.intensity = 1.0; // Low in daytime
    }

    createShadows() {
        const sg = new BABYLON.ShadowGenerator(2048, this.sunLight);
        sg.usePercentageCloserFiltering = true; // Premium PCF shadows
        sg.filteringQuality = BABYLON.ShadowGenerator.QUALITY_HIGH;
        sg.bias = 0.0005;
        sg.normalBias = 0.002;
        return sg;
    }

    createNightFloodlights() {
        // Place 4 powerful floodlight towers at the 4 corners of the stadium to light the pitch and seating evenly
        const towerData = [
            { pos: new BABYLON.Vector3(-60, 50, -60), target: new BABYLON.Vector3(-10, 0, -10) },
            { pos: new BABYLON.Vector3(60, 50, -60), target: new BABYLON.Vector3(10, 0, -10) },
            { pos: new BABYLON.Vector3(-60, 50, 60), target: new BABYLON.Vector3(-10, 0, 10) },
            { pos: new BABYLON.Vector3(60, 50, 60), target: new BABYLON.Vector3(10, 0, 10) }
        ];

        towerData.forEach((tower, index) => {
            const direction = tower.target.subtract(tower.pos).normalize();

            // Narrow spotlight beam angle and increase focus to light field and stands dramatically
            const light = new BABYLON.SpotLight(
                `stadiumFloodlight_${index}`,
                tower.pos, direction,
                Math.PI / 2.2, 2.0, this.scene
            );

            light.diffuse = new BABYLON.Color3(0.9, 0.95, 1.0); // Saturated crisp white floodlight cone
            light.specular = new BABYLON.Color3(0.9, 0.95, 1.0);
            light.range = 200; // Extend range to easily cover the ground from 50m height
            light.intensity = 0; // Off by default in Day mode
            light.setEnabled(false);
            
            this.floodlights.push(light);

            // Create high-fidelity shadow generator for each floodlight tower
            const sg = new BABYLON.ShadowGenerator(1024, light);
            sg.usePercentageCloserFiltering = true;
            sg.filteringQuality = BABYLON.ShadowGenerator.QUALITY_MEDIUM;
            sg.bias = 0.0008;
            sg.normalBias = 0.003;
            this.floodlightShadows.push(sg);
        });
    }

    createGlowMeshes() {
        const towerData = [
            new BABYLON.Vector3(-60, 50, -60),
            new BABYLON.Vector3(60, 50, -60),
            new BABYLON.Vector3(-60, 50, 60),
            new BABYLON.Vector3(60, 50, 60)
        ];

        towerData.forEach((pos, index) => {
            // Visual sphere at top of tower to bloom/glow at night under the GlowLayer
            const glowMesh = BABYLON.MeshBuilder.CreateSphere(`floodlightGlow_${index}`, {
                diameter: 4.5,
                segments: 16
            }, this.scene);

            glowMesh.position = pos.clone();

            const mat = new BABYLON.StandardMaterial(`floodlightGlowMat_${index}`, this.scene);
            mat.diffuseColor = new BABYLON.Color3(0.9, 0.95, 1.0);
            mat.emissiveColor = new BABYLON.Color3(0.9, 0.95, 1.0);
            mat.disableLighting = true;

            glowMesh.material = mat;
            glowMesh.isVisible = false; // Hidden by default

            this.glowMeshes.push(glowMesh);
        });
    }

    applyTheme(isDayMode) {
        if (isDayMode) {
            // DAY MODE: Bright, warm golden sunlit ambiance
            this.sunLight.setEnabled(true);
            this.sunLight.intensity = 3.6;
            
            this.ambientLight.intensity = 1.2;
            this.ambientLight.diffuse = new BABYLON.Color3(0.8, 0.9, 1.0);
            this.ambientLight.groundColor = new BABYLON.Color3(0.2, 0.35, 0.18);
            
            this.groundLight.intensity = 1.0;
            this.groundLight.diffuse = new BABYLON.Color3(0.95, 0.95, 0.9);
            this.groundLight.groundColor = new BABYLON.Color3(0.15, 0.28, 0.12);
            
            // Adjust exposure to simulate intense daylight
            if (this.scene.imageProcessingConfiguration) {
                this.scene.imageProcessingConfiguration.exposure = 1.35;
            }

            // Turn off floodlights and disable them to save rendering performance
            this.floodlights.forEach(light => {
                light.intensity = 0;
                light.setEnabled(false);
            });
            this.glowMeshes.forEach(mesh => mesh.isVisible = false);
        } else {
            // NIGHT MODE: Stadium floodlights activated, flooding the stadium with white light
            this.sunLight.intensity = 0.0;
            this.sunLight.setEnabled(false);
            
            // Super bright base ambient light to guarantee a brilliantly lit stadium
            this.ambientLight.intensity = 2.0;
            this.ambientLight.diffuse = new BABYLON.Color3(0.9, 0.95, 1.0); // Bright white-blue
            this.ambientLight.groundColor = new BABYLON.Color3(0.4, 0.5, 0.4); 
            
            // Overpowering ground fill light to make the grass and pitch glow
            this.groundLight.intensity = 3.0;
            this.groundLight.diffuse = new BABYLON.Color3(1.0, 1.0, 1.0); // Pure white light flooding the field
            this.groundLight.groundColor = new BABYLON.Color3(0.4, 0.5, 0.4);
            
            // Drastically boost exposure to make the night scene extremely bright and vibrant
            if (this.scene.imageProcessingConfiguration) {
                this.scene.imageProcessingConfiguration.exposure = 1.6;
            }

            // Activate floodlights and crank their intensity
            this.floodlights.forEach(light => {
                light.setEnabled(true);
                light.intensity = 25.0; // Extreme white floodlights from the corners

            });
            this.glowMeshes.forEach(mesh => mesh.isVisible = true);
        }
    }
}