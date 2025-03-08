import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Initialize scene
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87ceeb); // Sky blue background

// Add terrain chunk system
const chunkSize = 50;
const renderDistance = 5;
const loadedChunks = {};
const worldObjects = {};

// Initialize camera
const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
camera.position.set(0, 1.8 * 0.7 + 1, 5); // Position camera behind the player
camera.lookAt(0, 1.8 * 0.7, -1);

// Initialize renderer
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

// Add controls
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.8 * 0.7, 0); // Point at the character position
controls.enableDamping = true;
controls.dampingFactor = 0.1;
controls.maxPolarAngle = Math.PI * 0.9; // Prevent going below ground
controls.minDistance = 3; // Minimum zoom distance
controls.maxDistance = 10; // Maximum zoom distance

// Add WebsimSocket for multiplayer
const room = new WebsimSocket();
const players = {};
let isGeneratingCharacter = false;
let localPlayer = null;
let isGeneratingItem = false;

// Player inventory system
let inventory = JSON.parse(localStorage.getItem('playerInventory')) || [];

room.onopen = async () => {
    console.log("Connected to WebsimSocket server");
    // Safely retrieve our own presence, if it exists
    const myPresence = (room.party.presence && room.party.presence[room.party.client.id]) || {};
    // Create default character if we don't have presence data yet
    if (!myPresence || !myPresence.characterCode) {
        const defaultCharacter = createDefaultCharacter(room.party.client.username);
        scene.add(defaultCharacter);
        localPlayer = defaultCharacter;
        
        // Initialize presence with default character and position
        room.party.updatePresence({
            characterCode: null, // No custom character yet
            position: { x: 0, y: 0, z: 0 },
            rotation: { y: 0 }
        });
    }
    
    // Load world objects from database
    loadWorldObjects();
};

// Subscribe to presence updates to track all players
room.party.subscribePresence((presence) => {
    for (const clientId in presence) {
        if (clientId === room.party.client.id) continue; // Skip ourselves
        
        const playerData = presence[clientId];
        if (!playerData) continue; // Skip if playerData is undefined
        
        // If this is a player we know about, update their position
        if (players[clientId]) {
            // If player has updated their character, recreate it
            if (playerData.characterCode !== players[clientId].userData.characterCode) {
                scene.remove(players[clientId]);
                
                // Create new character from code or use default
                if (playerData.characterCode) {
                    const newCharacter = createCharacterFromCode(
                        playerData.characterCode, 
                        clientId, 
                        room.party.peers[clientId]?.username || "Unknown"
                    );
                    if (newCharacter) {
                        // Preserve position and rotation when creating new character
                        const preservedPosition = players[clientId] ? {
                            x: players[clientId].position.x,
                            y: players[clientId].position.y,
                            z: players[clientId].position.z
                        } : playerData.position;
                        
                        const preservedRotation = players[clientId] ? {
                            y: players[clientId].rotation.y
                        } : playerData.rotation;
                        
                        players[clientId] = newCharacter;
                        players[clientId].userData = players[clientId].userData || {};
                        players[clientId].userData.characterCode = playerData.characterCode;
                        
                        // Apply preserved position and rotation
                        if (preservedPosition) {
                            players[clientId].position.set(
                                preservedPosition.x,
                                preservedPosition.y,
                                preservedPosition.z
                            );
                        }
                        
                        if (preservedRotation) {
                            players[clientId].rotation.y = preservedRotation.y;
                        }
                        
                        scene.add(players[clientId]);
                    } else {
                        // Fallback to default if character creation fails
                        players[clientId] = createDefaultCharacter(
                            room.party.peers[clientId]?.username || "Unknown"
                        );
                        players[clientId].userData = players[clientId].userData || {};
                        players[clientId].userData.characterCode = null;
                        scene.add(players[clientId]);
                    }
                } else {
                    players[clientId] = createDefaultCharacter(
                        room.party.peers[clientId]?.username || "Unknown"
                    );
                    players[clientId].userData = players[clientId].userData || {};
                    players[clientId].userData.characterCode = null;
                    scene.add(players[clientId]);
                }
            }
            
            // Update position and rotation
            if (playerData.position) {
                players[clientId].position.set(
                    playerData.position.x,
                    playerData.position.y,
                    playerData.position.z
                );
            }
            
            if (playerData.rotation) {
                players[clientId].rotation.y = playerData.rotation.y;
            }
        } 
        // If this is a new player, create their character
        else if (room.party.peers[clientId]) {
            const username = room.party.peers[clientId].username;
            
            if (playerData.characterCode) {
                players[clientId] = createCharacterFromCode(
                    playerData.characterCode, 
                    clientId, 
                    username
                );
            } else {
                players[clientId] = createDefaultCharacter(username);
            }
            
            players[clientId].userData = players[clientId].userData || {};
            players[clientId].userData.characterCode = playerData.characterCode;
            
            // Set initial position and rotation if available
            if (playerData.position) {
                players[clientId].position.set(
                    playerData.position.x,
                    playerData.position.y,
                    playerData.position.z
                );
            }
            
            if (playerData.rotation) {
                players[clientId].rotation.y = playerData.rotation.y;
            }
            
            scene.add(players[clientId]);
        }
    }
    
    // Check for disconnected players
    for (const clientId in players) {
        if (!presence[clientId]) {
            scene.remove(players[clientId]);
            delete players[clientId];
        }
    }
};

// Movement variables
const moveSpeed = 0.6 * 3;
let moveForward = false;
let moveBackward = false;
let moveLeft = false;
let moveRight = false;
let isJumping = false;
let jumpVelocity = 0;
const jumpHeight = 1.5;
const gravity = 5;
let prevTime = performance.now();
const velocity = new THREE.Vector3();
const direction = new THREE.Vector3();
const playerDirection = new THREE.Vector3();

// Instructions overlay
const overlay = document.createElement('div');
overlay.style.position = 'absolute';
overlay.style.top = '0';
overlay.style.left = '0';
overlay.style.width = '100%';
overlay.style.height = '100%';
overlay.style.background = 'rgba(0,0,0,0.5)';
overlay.style.color = '#fff';
overlay.style.display = 'flex';
overlay.style.justifyContent = 'center';
overlay.style.alignItems = 'center';
overlay.style.flexDirection = 'column';
overlay.style.zIndex = '100';
overlay.innerHTML = '<h1>Click to start</h1><p>Move: WASD / Arrow Keys</p><p>Jump: Space</p><p>Chat: /</p><p>Rotate camera: Mouse drag</p><p>Zoom: Mouse wheel</p>';
document.body.appendChild(overlay);

// Click to start controls
overlay.addEventListener('click', () => {
    overlay.style.display = 'none';
    promptContainer.style.display = 'block';
});

document.addEventListener('click', () => {
    if (overlay.style.display === 'flex') {
        overlay.style.display = 'none';
        promptContainer.style.display = 'block';
    }
});

// Movement event listeners
const onKeyDown = function (event) {
    switch (event.code) {
        case 'ArrowUp':
        case 'KeyW':
            moveBackward = true;
            break;
        case 'ArrowLeft':
        case 'KeyA':
            moveLeft = true;
            break;
        case 'ArrowDown':
        case 'KeyS':
            moveForward = true;
            break;
        case 'ArrowRight':
        case 'KeyD':
            moveRight = true;
            break;
        case 'Space':
            if (!isJumping && localPlayer) {
                isJumping = true;
                jumpVelocity = Math.sqrt(2 * gravity * jumpHeight);
            }
            break;
    }
};

const onKeyUp = function (event) {
    switch (event.code) {
        case 'ArrowUp':
        case 'KeyW':
            moveBackward = false;
            break;
        case 'ArrowLeft':
        case 'KeyA':
            moveLeft = false;
            break;
        case 'ArrowDown':
        case 'KeyS':
            moveForward = false;
            break;
        case 'ArrowRight':
        case 'KeyD':
            moveRight = false;
            break;
    }
};

document.addEventListener('keydown', onKeyDown);
document.addEventListener('keyup', onKeyUp);

// Add lights
const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
scene.add(ambientLight);

// Enhanced sunlight
const sunLight = new THREE.DirectionalLight(0xffffd0, 1.2);
sunLight.position.set(50, 100, 50);
sunLight.castShadow = true;
sunLight.shadow.mapSize.width = 4096;
sunLight.shadow.mapSize.height = 4096;
sunLight.shadow.camera.near = 0.5;
sunLight.shadow.camera.far = 500;
sunLight.shadow.camera.left = -100;
sunLight.shadow.camera.right = 100;
sunLight.shadow.camera.top = 100;
sunLight.shadow.camera.bottom = -100;
sunLight.shadow.bias = -0.0003;
scene.add(sunLight);

// Add subtle sky hemisphere light for more realistic outdoor lighting
const hemiLight = new THREE.HemisphereLight(0x87ceeb, 0x404040, 0.4);
scene.add(hemiLight);

// Create flat green ground
function createGround() {
    generateTerrainChunk(0, 0);
}

// Generate a terrain chunk at specified coordinates
function generateTerrainChunk(chunkX, chunkZ) {
    const chunkKey = `${chunkX},${chunkZ}`;
    
    // Check if chunk already exists
    if (loadedChunks[chunkKey]) return loadedChunks[chunkKey];
    
    const groundGeometry = new THREE.PlaneGeometry(chunkSize, chunkSize, 8, 8);
    const groundMaterial = new THREE.MeshStandardMaterial({ 
        color: 0x3c8f3c,  // Grass green
        roughness: 0.8,
        metalness: 0.1
    });
    const ground = new THREE.Mesh(groundGeometry, groundMaterial);
    ground.rotation.x = -Math.PI / 2;
    ground.position.x = chunkX * chunkSize;
    ground.position.y = 0;
    ground.position.z = chunkZ * chunkSize;
    ground.receiveShadow = true;
    scene.add(ground);
    
    // Add the chunk to our loaded chunks
    loadedChunks[chunkKey] = ground;
    
    // Randomly place trees in this chunk
    const treesCount = Math.floor(Math.random() * 5) + 1;
    for (let i = 0; i < treesCount; i++) {
        const x = (Math.random() - 0.5) * chunkSize + chunkX * chunkSize;
        const z = (Math.random() - 0.5) * chunkSize + chunkZ * chunkSize;
        createTree(x, z);
    }
    
    return ground;
}

// Update terrain chunks based on player position
function updateTerrainChunks() {
    if (!localPlayer) return;
    
    const currentChunkX = Math.floor(localPlayer.position.x / chunkSize);
    const currentChunkZ = Math.floor(localPlayer.position.z / chunkSize);
    
    // Generate chunks around the player
    for (let x = currentChunkX - renderDistance; x <= currentChunkX + renderDistance; x++) {
        for (let z = currentChunkZ - renderDistance; z <= currentChunkZ + renderDistance; z++) {
            generateTerrainChunk(x, z);
        }
    }
    
    // Unload far away chunks
    for (const key in loadedChunks) {
        const [chunkX, chunkZ] = key.split(',').map(Number);
        if (Math.abs(chunkX - currentChunkX) > renderDistance + 1 || 
            Math.abs(chunkZ - currentChunkZ) > renderDistance + 1) {
            scene.remove(loadedChunks[key]);
            delete loadedChunks[key];
        }
    }
}

// Function to create a simple tree
function createTree(x, z) {
    const treeGroup = new THREE.Group();
    
    // Tree trunk
    const trunkGeometry = new THREE.CylinderGeometry(0.5, 0.6, 4, 8);
    const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x8B4513 });
    const trunk = new THREE.Mesh(trunkGeometry, trunkMaterial);
    trunk.position.y = 2;
    trunk.castShadow = true;
    trunk.receiveShadow = true;
    treeGroup.add(trunk);
    
    // Tree leaves
    const leavesGeometry = new THREE.SphereGeometry(2.5, 16, 16);
    const leavesMaterial = new THREE.MeshStandardMaterial({ 
        color: 0x2e8b57, 
        roughness: 0.9 
    });
    const leaves = new THREE.Mesh(leavesGeometry, leavesMaterial);
    leaves.position.y = 5;
    leaves.castShadow = true;
    leaves.receiveShadow = true;
    treeGroup.add(leaves);
    
    treeGroup.position.set(x, 0, z);
    scene.add(treeGroup);
}

// Add UI element for prompt input
const promptContainer = document.createElement('div');
promptContainer.style.position = 'absolute';
promptContainer.style.bottom = '20px';
promptContainer.style.left = '20px';
promptContainer.style.display = 'none';
promptContainer.style.zIndex = '10';

const promptInput = document.createElement('input');
promptInput.type = 'text';
promptInput.placeholder = 'Describe your character...';
promptInput.style.width = '300px';
promptInput.style.padding = '10px';
promptInput.style.fontSize = '16px';
promptInput.style.border = '2px solid #333';
promptInput.style.borderRadius = '5px';
promptContainer.appendChild(promptInput);

const promptButton = document.createElement('button');
promptButton.textContent = 'Create Character';
promptButton.style.marginLeft = '10px';
promptButton.style.padding = '10px 15px';
promptButton.style.fontSize = '16px';
promptButton.style.background = '#4CAF50';
promptButton.style.color = 'white';
promptButton.style.border = 'none';
promptButton.style.borderRadius = '5px';
promptButton.style.cursor = 'pointer';
promptContainer.appendChild(promptButton);

document.body.appendChild(promptContainer);

// Add loading indicator
const loadingIndicator = document.createElement('div');
loadingIndicator.style.position = 'fixed';
loadingIndicator.style.bottom = '20px';
loadingIndicator.style.left = '50%';
loadingIndicator.style.transform = 'translateX(-50%)';
loadingIndicator.style.padding = '20px 40px';
loadingIndicator.style.background = 'rgba(0,0,0,0.7)';
loadingIndicator.style.color = 'white';
loadingIndicator.style.fontSize = '24px';
loadingIndicator.style.borderRadius = '10px';
loadingIndicator.style.zIndex = '1000';
loadingIndicator.style.display = 'none';
loadingIndicator.textContent = 'Generating your character...';
document.body.appendChild(loadingIndicator);

// Function to show/hide loading indicator
function showLoading(show) {
    loadingIndicator.style.display = show ? 'block' : 'none';
}

// Handle character prompt submission
promptButton.addEventListener('click', async () => {
    const userPrompt = promptInput.value.trim();
    if (!userPrompt) return;
    
    if (isGeneratingCharacter) {
        alert("Please wait while your character is being generated.");
        return;
    }
    
    isGeneratingCharacter = true;
    showLoading(true);
    
    try {
        // Generate character model code
        const characterCode = await generateCharacterCode(userPrompt);
        
        // Store current position and rotation before removing the old character
        const currentPosition = localPlayer ? { 
            x: localPlayer.position.x, 
            y: localPlayer.position.y, 
            z: localPlayer.position.z 
        } : { x: 0, y: 0, z: 0 };
        const currentRotation = localPlayer ? { y: localPlayer.rotation.y } : { y: 0 };
        
        // Remove old character and create new one
        if (localPlayer) {
            scene.remove(localPlayer);
        }
        
        localPlayer = createCharacterFromCode(characterCode, null, room.party.client.username);
        
        // Apply stored position and rotation to new character
        localPlayer.position.set(currentPosition.x, currentPosition.y, currentPosition.z);
        localPlayer.rotation.y = currentRotation.y;
        
        scene.add(localPlayer);
        
        // Update presence with new character code and preserved position/rotation
        room.party.updatePresence({
            characterCode: characterCode,
            description: userPrompt,
            position: currentPosition,
            rotation: currentRotation
        });
        
        // Clear input
        promptInput.value = '';
    } catch (error) {
        console.error("Error generating character:", error);
        alert("Failed to generate character. Please try again.");
    } finally {
        isGeneratingCharacter = false;
        showLoading(false);
    }
});

// Function to call AI and generate Three.js code for a character
async function generateCharacterCode(userPrompt) {
    try {
        const prompt = `Create Three.js code for a character model based on this description: ${userPrompt}

The code should be a valid JavaScript function that follows this format:
function createCharacter(THREE) {
    const group = new THREE.Group();
    
    // Your generated code goes here
    // Add objects to the group
    
    return group;
}

Important requirements:
1. The character should be centered at origin (0,0,0)
2. Keep the character proportional to a human (about 1.7 units tall)
3. Use only Three.js built-in geometries and materials
4. All meshes should have .castShadow = true
5. All meshes should have .receiveShadow = true
6. Return a THREE.Group containing all objects
7. Make sure the code is safe (no fetch, eval, etc.)
8. Be creative with colors and shapes to match the description`;

        const completion = await websim.chat.completions.create({
            messages: [
                { role: "system", content: "You are an expert Three.js developer who creates visually appealing 3D character models." },
                { role: "user", content: prompt }
            ]
        });

        const codeResponse = completion.content;
        
        // Extract just the function from the response
        const functionMatch = codeResponse.match(/function createCharacter\(THREE\) \{[\s\S]*return group;[\s\S]*\}/);
        if (!functionMatch) {
            throw new Error("Could not find valid function in generated code");
        }
        
        return functionMatch[0];
    } catch (error) {
        console.error("Error generating character code:", error);
        throw error;
    }
}

// Create and apply character model from code
function createCharacterFromCode(code, clientId, username) {
    try {
        // Create a new function from the code string
        const createCharacterFunc = new Function('THREE', `
            ${code}
            return createCharacter(THREE);
        `);
        
        // Call the function to create the character
        const characterGroup = createCharacterFunc(THREE);
        
        // Create text for username above player
        const textCanvas = document.createElement('canvas');
        const context = textCanvas.getContext('2d');
        textCanvas.width = 128; 
        textCanvas.height = 32; 
        context.font = 'bold 16px Arial'; 
        context.fillStyle = 'white';
        context.strokeStyle = 'black';
        context.lineWidth = 4;
        context.textAlign = 'center';
        context.strokeText(username, 64, 20); 
        context.fillText(username, 64, 20); 
        
        const texture = new THREE.CanvasTexture(textCanvas);
        texture.needsUpdate = true;
        const textMaterial = new THREE.SpriteMaterial({ 
            map: texture,
            transparent: true,
            sizeAttenuation: true,
            depthTest: false
        });
        const textSprite = new THREE.Sprite(textMaterial);
        textSprite.scale.set(1.2, 0.3, 1); 
        textSprite.position.y = 2.1 * 0.7; 
        textSprite.renderOrder = 1;
        characterGroup.add(textSprite);
        
        // Adjust the character's vertical position so its lowest part is at ground level
        adjustModelElevation(characterGroup);
        
        // If this is another player, we need to keep track of their model
        if (clientId) {
            return characterGroup;
        } else {
            // This is for the local player preview
            return characterGroup;
        }
    } catch (error) {
        console.error("Error creating character from code:", error);
        return null;
    }
}

// Send position updates to other players
function sendPositionUpdate() {
    if (localPlayer) {
        room.party.updatePresence({
            position: {
                x: localPlayer.position.x,
                y: localPlayer.position.y,
                z: localPlayer.position.z
            },
            rotation: { y: localPlayer.rotation.y }
        });
    }
}

// Default character creation function using the createPlayerModel function
function createDefaultCharacter(username) {
    // Import from player.js but with any needed modifications
    const playerGroup = new THREE.Group();
    
    // Create a simple avatar body
    const bodyGeometry = new THREE.CapsuleGeometry(0.3 * 0.7, 1.2 * 0.7, 4, 8);
    
    // Generate consistent color from username
    const hash = username.split('').reduce((a, b) => {
        a = ((a << 5) - a) + b.charCodeAt(0);
        return a & a;
    }, 0);
    const color = new THREE.Color(Math.abs(hash) % 0xffffff);
    
    const bodyMaterial = new THREE.MeshStandardMaterial({ color });
    const body = new THREE.Mesh(bodyGeometry, bodyMaterial);
    body.position.y = 0.9 * 0.7;
    body.castShadow = true;
    playerGroup.add(body);
    
    // Create text for username above player
    const textCanvas = document.createElement('canvas');
    const context = textCanvas.getContext('2d');
    textCanvas.width = 128; 
    textCanvas.height = 32; 
    context.font = 'bold 16px Arial'; 
    context.fillStyle = 'white';
    context.strokeStyle = 'black';
    context.lineWidth = 4;
    context.textAlign = 'center';
    context.strokeText(username, 64, 20); 
    context.fillText(username, 64, 20); 
    
    const texture = new THREE.CanvasTexture(textCanvas);
    texture.needsUpdate = true;
    const textMaterial = new THREE.SpriteMaterial({ 
        map: texture,
        transparent: true,
        sizeAttenuation: true,
        depthTest: false
    });
    const textSprite = new THREE.Sprite(textMaterial);
    textSprite.scale.set(1.2, 0.3, 1); 
    textSprite.position.y = 2.1 * 0.7; 
    textSprite.renderOrder = 1;
    playerGroup.add(textSprite);
    
    // Elevate the default character so that its lowest point is at ground level
    adjustModelElevation(playerGroup);
    
    return playerGroup;
}

// Helper function to adjust character elevation
function adjustModelElevation(group) {
    // Compute the bounding box of the group to determine its lowest point
    const box = new THREE.Box3().setFromObject(group);
    
    // Check if the character is too large and scale it down if needed
    const maxHeight = 4; // Maximum allowed height
    const maxWidth = 3;  // Maximum allowed width/depth
    
    const height = box.max.y - box.min.y;
    const width = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
    
    if (height > maxHeight || width > maxWidth) {
        const scaleFactorHeight = height > maxHeight ? maxHeight / height : 1;
        const scaleFactorWidth = width > maxWidth ? maxWidth / width : 1;
        const scaleFactor = Math.min(scaleFactorHeight, scaleFactorWidth);
        
        group.scale.set(scaleFactor, scaleFactor, scaleFactor);
        
        // Recompute bounding box after scaling
        box.setFromObject(group);
    }
    
    // Store the original y position to preserve height above ground
    const originalY = group.position.y;
    
    // Determine appropriate y-position offset to place character on ground
    let offsetY = 0;
    if (box.min.y < 0) {
        // If the model extends below ground, raise it
        offsetY = -box.min.y;
    }
    
    // Apply the offset while preserving any intentional height above ground
    if (offsetY !== 0) {
        group.position.y = originalY + offsetY;
    }
}

// Simplified chat display function
function showChatBubble(username, message, playerModel) {
    // Remove any existing chat bubble
    const existingBubble = playerModel.children.find(child => child.userData.isChatBubble);
    if (existingBubble) {
        playerModel.remove(existingBubble);
    }
    
    // Create canvas for chat text
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    
    // Set canvas size 
    const maxWidth = 512; 
    const padding = 10;
    context.font = '24px Arial'; 
    const textWidth = Math.min(context.measureText(message).width, maxWidth);
    const canvasWidth = textWidth + padding * 2;
    const canvasHeight = 48; 
    
    canvas.width = canvasWidth;
    canvas.height = canvasHeight;
    
    // Draw text with improved clarity
    context.fillStyle = 'white';
    context.strokeStyle = 'black';
    context.lineWidth = 4;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.strokeText(message, canvasWidth / 2, canvasHeight / 2);
    context.fillText(message, canvasWidth / 2, canvasHeight / 2);
    
    // Create sprite with better resolution
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    texture.minFilter = THREE.LinearFilter; 
    texture.magFilter = THREE.LinearFilter; 
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(material);
    
    // Position above player and name tag
    sprite.position.y = 2.6 * 0.7;
    sprite.scale.set(canvasWidth / 50, canvasHeight / 50, 1); 
    sprite.userData.isChatBubble = true;
    sprite.renderOrder = 1;
    
    playerModel.add(sprite);
    
    // Remove chat after 5 seconds
    setTimeout(() => {
        if (playerModel && playerModel.children && playerModel.children.includes(sprite)) {
            playerModel.remove(sprite);
        }
    }, 5000);
}

// Variables for position update throttling
let lastPositionUpdate = 0;

// Animation loop
function animate() {
    requestAnimationFrame(animate);
    
    // Handle movement
    const time = performance.now();
    const delta = (time - prevTime) / 1000;
    
    velocity.x -= velocity.x * 10.0 * delta;
    velocity.z -= velocity.z * 10.0 * delta;
    
    direction.z = Number(moveForward) - Number(moveBackward);
    direction.x = Number(moveRight) - Number(moveLeft);
    direction.normalize();
    
    // Handle jumping
    if (localPlayer) {
        if (isJumping) {
            localPlayer.position.y += jumpVelocity * delta;
            jumpVelocity -= gravity * delta;
            
            // Return to ground
            if (localPlayer.position.y <= 0) {
                localPlayer.position.y = 0;
                isJumping = false;
                
                // Re-adjust model elevation after landing to prevent clipping
                adjustModelElevation(localPlayer);
            }
        }
    }
    
    // Calculate movement direction relative to camera orientation
    playerDirection.set(0, 0, 0);
    if (moveForward || moveBackward) playerDirection.z = -direction.z;
    if (moveLeft || moveRight) playerDirection.x = -direction.x;
    
    if (playerDirection.length() > 0) {
        playerDirection.normalize();
        
        // Get camera direction (excluding Y axis)
        const cameraDirection = new THREE.Vector3();
        camera.getWorldDirection(cameraDirection);
        cameraDirection.y = 0;
        cameraDirection.normalize();
        
        // Calculate movement angle based on camera orientation
        const angle = Math.atan2(cameraDirection.x, cameraDirection.z);
        
        // Rotate movement vector by camera angle
        playerDirection.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
        
        // Apply movement
        if (localPlayer) {
            localPlayer.position.x += playerDirection.x * moveSpeed * delta;
            localPlayer.position.z += playerDirection.z * moveSpeed * delta;
            
            // Rotate the player model to face the movement direction
            if (playerDirection.length() > 0) {
                localPlayer.rotation.y = Math.atan2(playerDirection.x, playerDirection.z);
            }
            
            // Update camera target to follow player
            controls.target.set(localPlayer.position.x, localPlayer.position.y + 1.8 * 0.7, localPlayer.position.z);
        }
    }
    
    controls.update(); // Update controls for damping effect
    
    prevTime = time;
    
    // Send position updates approximately 10 times per second
    const positionUpdateInterval = 100; // milliseconds
    if (time - lastPositionUpdate > positionUpdateInterval && localPlayer) {
        // Get current presence data to avoid overwriting other fields
        const currentPresence = room.party.presence && room.party.presence[room.party.client.id] || {};
        
        // Update presence with position data
        room.party.updatePresence({
            ...currentPresence, // Preserve existing data
            position: {
                x: localPlayer.position.x,
                y: localPlayer.position.y,
                z: localPlayer.position.z
            },
            rotation: { y: localPlayer.rotation.y }
        });
        
        // Also send a direct event for immediate updates
        room.send({
            type: 'playerMove',
            position: {
                x: localPlayer.position.x,
                y: localPlayer.position.y,
                z: localPlayer.position.z
            },
            rotation: { y: localPlayer.rotation.y }
        });
        
        lastPositionUpdate = time;
    }
    
    // Update player text sprites to face camera
    for (const clientId in players) {
        const playerModel = players[clientId];
        // Make all sprites face the camera
        if (playerModel.children) {
            playerModel.children.forEach(child => {
                if (child instanceof THREE.Sprite) {
                    child.lookAt(camera.position);
                    // Ensure sprite is always rendered on top
                    child.renderOrder = 1;
                    child.material.depthTest = false;
                }
            });
        }
    }
    
    // Do the same for local player
    if (localPlayer && localPlayer.children) {
        localPlayer.children.forEach(child => {
            if (child instanceof THREE.Sprite) {
                child.lookAt(camera.position);
                // Ensure sprite is always rendered on top
                child.renderOrder = 1;
                child.material.depthTest = false;
            }
        });
    }
    
    // Update terrain chunks based on player position
    updateTerrainChunks();
    
    // Update item preview position if active
    if (selectedInventoryItem && itemPreview) {
        updateItemPreviewPosition();
    }
    
    // Check for object interaction
    checkObjectInteraction();
    
    renderer.render(scene, camera);
}

// Add UI element for chat
const chatContainer = document.createElement('div');
chatContainer.style.position = 'absolute';
chatContainer.style.bottom = '20px';         // moved closer to the bottom
chatContainer.style.right = '20px';          // position at the right instead of left
chatContainer.style.zIndex = '10';
chatContainer.style.display = 'block';       // always visible

const chatInput = document.createElement('input');
chatInput.type = 'text';
chatInput.placeholder = '/ to chat';        // updated placeholder text
chatInput.style.width = '300px';
chatInput.style.padding = '10px';
chatInput.style.fontSize = '16px';
chatInput.style.border = '2px solid #333';
chatInput.style.borderRadius = '5px';
document.body.appendChild(chatContainer);
chatContainer.appendChild(chatInput);

// Update keydown listener: on pressing "/" just focus the chat input (do not toggle visibility)
document.addEventListener('keydown', (event) => {
    if (event.code === 'Slash' && overlay.style.display !== 'flex') {
        chatInput.focus();
        event.preventDefault();
    }
});

// Updated chat message submission: remove auto-hiding of the chat container
function sendChatMessage() {
    const message = chatInput.value.trim();
    if (message) {
        room.send({
            type: 'chatMessage',
            message: message
        });
        chatInput.value = '';
        showChatBubble(room.party.client.username, message, localPlayer);
    }
    // Removed the line that hid the chat container
}

const chatButton = document.createElement('button');
chatButton.textContent = 'Send';
chatButton.style.marginLeft = '10px';
chatButton.style.padding = '10px 15px';
chatButton.style.fontSize = '16px';
chatButton.style.background = '#4CAF50';
chatButton.style.color = 'white';
chatButton.style.border = 'none';
chatButton.style.borderRadius = '5px';
chatButton.style.cursor = 'pointer';
chatContainer.appendChild(chatButton);

chatButton.addEventListener('click', sendChatMessage);
chatInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
        sendChatMessage();
    } else if (event.key === 'Escape') {
        // Removed the line that hid the chat container
    }
});

// Add inventory UI
const inventoryContainer = document.createElement('div');
inventoryContainer.style.position = 'absolute';
inventoryContainer.style.top = '20px';
inventoryContainer.style.right = '20px';
inventoryContainer.style.width = '200px';
inventoryContainer.style.maxHeight = '80vh';
inventoryContainer.style.overflowY = 'auto';
inventoryContainer.style.background = 'rgba(0,0,0,0.7)';
inventoryContainer.style.color = 'white';
inventoryContainer.style.padding = '10px';
inventoryContainer.style.borderRadius = '5px';
inventoryContainer.style.zIndex = '10';
inventoryContainer.innerHTML = '<h3>Inventory</h3><div id="inventory-items"></div>';

const createItemButton = document.createElement('button');
createItemButton.textContent = 'Create New Item';
createItemButton.style.width = '100%';
createItemButton.style.padding = '10px';
createItemButton.style.marginTop = '10px';
createItemButton.style.background = '#4CAF50';
createItemButton.style.color = 'white';
createItemButton.style.border = 'none';
createItemButton.style.borderRadius = '5px';
createItemButton.style.cursor = 'pointer';
inventoryContainer.appendChild(createItemButton);

document.body.appendChild(inventoryContainer);

// Function to update inventory display
function updateInventoryUI() {
    const inventoryItems = document.getElementById('inventory-items');
    inventoryItems.innerHTML = '';
    
    if (inventory.length === 0) {
        inventoryItems.innerHTML = '<p>No items yet. Create something!</p>';
        return;
    }
    
    inventory.forEach((item, index) => {
        const itemElement = document.createElement('div');
        itemElement.style.padding = '5px';
        itemElement.style.margin = '5px 0';
        itemElement.style.background = 'rgba(255,255,255,0.1)';
        itemElement.style.borderRadius = '3px';
        itemElement.style.cursor = 'pointer';
        itemElement.innerHTML = `<div>${item.name}</div>`;
        
        itemElement.addEventListener('click', () => {
            selectItemToPlace(index);
        });
        
        inventoryItems.appendChild(itemElement);
    });
}

// Create item modal
const itemCreationModal = document.createElement('div');
itemCreationModal.style.position = 'fixed';
itemCreationModal.style.top = '0';
itemCreationModal.style.left = '0';
itemCreationModal.style.width = '100%';
itemCreationModal.style.height = '100%';
itemCreationModal.style.background = 'rgba(0,0,0,0.8)';
itemCreationModal.style.zIndex = '100';
itemCreationModal.style.display = 'none';
itemCreationModal.style.justifyContent = 'center';
itemCreationModal.style.alignItems = 'center';
itemCreationModal.style.flexDirection = 'column';

const itemCreationForm = document.createElement('div');
itemCreationForm.style.width = '500px';
itemCreationForm.style.padding = '20px';
itemCreationForm.style.background = '#333';
itemCreationForm.style.borderRadius = '10px';
itemCreationForm.style.color = 'white';

const itemNameInput = document.createElement('input');
itemNameInput.type = 'text';
itemNameInput.placeholder = 'Item Name';
itemNameInput.style.width = '100%';
itemNameInput.style.padding = '10px';
itemNameInput.style.margin = '10px 0';
itemNameInput.style.boxSizing = 'border-box';

const itemDescriptionInput = document.createElement('textarea');
itemDescriptionInput.placeholder = 'Describe your item in detail...';
itemDescriptionInput.style.width = '100%';
itemDescriptionInput.style.padding = '10px';
itemDescriptionInput.style.margin = '10px 0';
itemDescriptionInput.style.height = '100px';
itemDescriptionInput.style.boxSizing = 'border-box';

const itemCreateButton = document.createElement('button');
itemCreateButton.textContent = 'Generate Item';
itemCreateButton.style.width = '100%';
itemCreateButton.style.padding = '10px';
itemCreateButton.style.margin = '10px 0';
itemCreateButton.style.background = '#4CAF50';
itemCreateButton.style.color = 'white';
itemCreateButton.style.border = 'none';
itemCreateButton.style.borderRadius = '5px';

const itemCancelButton = document.createElement('button');
itemCancelButton.textContent = 'Cancel';
itemCancelButton.style.width = '100%';
itemCancelButton.style.padding = '10px';
itemCancelButton.style.margin = '5px 0';
itemCancelButton.style.background = '#f44336';
itemCancelButton.style.color = 'white';
itemCancelButton.style.border = 'none';
itemCancelButton.style.borderRadius = '5px';

itemCreationForm.appendChild(document.createElement('h2')).textContent = 'Create New Item';
itemCreationForm.appendChild(itemNameInput);
itemCreationForm.appendChild(itemDescriptionInput);
itemCreationForm.appendChild(itemCreateButton);
itemCreationForm.appendChild(itemCancelButton);
itemCreationModal.appendChild(itemCreationForm);

document.body.appendChild(itemCreationModal);

// Open item creation modal
createItemButton.addEventListener('click', () => {
    itemCreationModal.style.display = 'flex';
});

// Close item creation modal
itemCancelButton.addEventListener('click', () => {
    itemCreationModal.style.display = 'none';
});

// Handle item creation
itemCreateButton.addEventListener('click', async () => {
    const name = itemNameInput.value.trim();
    const description = itemDescriptionInput.value.trim();
    
    if (!name || !description) {
        alert('Please provide both a name and description');
        return;
    }
    
    if (isGeneratingItem) {
        alert('Already generating an item, please wait');
        return;
    }
    
    isGeneratingItem = true;
    showLoading(true);
    
    try {
        // Generate item code using AI
        const itemCode = await generateItemCode(description);
        
        // Add to inventory
        inventory.push({
            name,
            description,
            code: itemCode,
            created: Date.now()
        });
        
        // Save to localStorage
        localStorage.setItem('playerInventory', JSON.stringify(inventory));
        
        // Update UI
        updateInventoryUI();
        
        // Close modal and clear inputs
        itemCreationModal.style.display = 'none';
        itemNameInput.value = '';
        itemDescriptionInput.value = '';
    } catch (error) {
        console.error('Error generating item:', error);
        alert('Failed to generate item. Please try again.');
    } finally {
        isGeneratingItem = false;
        showLoading(false);
    }
});

// Function to generate item code using AI
async function generateItemCode(description) {
    try {
        const prompt = `Create Three.js code for a 3D object based on this description: ${description}

The code should be a valid JavaScript function that follows this format:
function createItem(THREE) {
    const group = new THREE.Group();
    
    // Your generated code goes here
    // Add objects to the group
    
    return group;
}

Important requirements:
1. The object should be centered at origin (0,0,0)
2. Keep the object reasonably sized (around 1-2 units in each dimension)
3. Use only Three.js built-in geometries and materials
4. All meshes should have .castShadow = true
5. All meshes should have .receiveShadow = true
6. Return a THREE.Group containing all objects
7. Make sure the code is safe (no fetch, eval, etc.)
8. Be creative with colors and shapes to match the description`;

        const completion = await websim.chat.completions.create({
            messages: [
                { role: "system", content: "You are an expert Three.js developer who creates visually appealing 3D models." },
                { role: "user", content: prompt }
            ]
        });

        const codeResponse = completion.content;
        
        // Extract just the function from the response
        const functionMatch = codeResponse.match(/function createItem\(THREE\) \{[\s\S]*return group;[\s\S]*\}/);
        if (!functionMatch) {
            throw new Error("Could not find valid function in generated code");
        }
        
        return functionMatch[0];
    } catch (error) {
        console.error("Error generating item code:", error);
        throw error;
    }
}

// Place item in world
let selectedInventoryItem = null;
let itemPreview = null;

function selectItemToPlace(inventoryIndex) {
    selectedInventoryItem = inventory[inventoryIndex];
    
    // Remove existing preview if any
    if (itemPreview) {
        scene.remove(itemPreview);
        itemPreview = null;
    }
    
    // Create preview
    try {
        const createItemFunc = new Function('THREE', `
            ${selectedInventoryItem.code}
            return createItem(THREE);
        `);
        
        itemPreview = createItemFunc(THREE);
        itemPreview.userData.isPreview = true;
        itemPreview.userData.itemData = selectedInventoryItem;
        
        // Make preview semi-transparent
        itemPreview.traverse(child => {
            if (child.isMesh) {
                child.material = child.material.clone();
                child.material.transparent = true;
                child.material.opacity = 0.7;
            }
        });
        
        scene.add(itemPreview);
        
        // Add help text overlay
        showOverlayMessage('Click to place item, ESC to cancel');
    } catch (error) {
        console.error('Error creating item preview:', error);
        alert('Failed to create item preview');
        selectedInventoryItem = null;
    }
}

// Show overlay message
function showOverlayMessage(message, duration = 0) {
    const msgOverlay = document.createElement('div');
    msgOverlay.style.position = 'fixed';
    msgOverlay.style.bottom = '100px';
    msgOverlay.style.left = '50%';
    msgOverlay.style.transform = 'translateX(-50%)';
    msgOverlay.style.padding = '10px 20px';
    msgOverlay.style.background = 'rgba(0,0,0,0.7)';
    msgOverlay.style.color = 'white';
    msgOverlay.style.borderRadius = '5px';
    msgOverlay.style.zIndex = '100';
    msgOverlay.textContent = message;
    document.body.appendChild(msgOverlay);
    
    if (duration > 0) {
        setTimeout(() => {
            document.body.removeChild(msgOverlay);
        }, duration);
    } else {
        // Store reference to remove later
        window.currentOverlayMsg = msgOverlay;
    }
}

function clearOverlayMessage() {
    if (window.currentOverlayMsg) {
        document.body.removeChild(window.currentOverlayMsg);
        window.currentOverlayMsg = null;
    }
}

// Cancel item placement
document.addEventListener('keydown', event => {
    if (event.code === 'Escape' && selectedInventoryItem !== null) {
        if (itemPreview) {
            scene.remove(itemPreview);
            itemPreview = null;
        }
        selectedInventoryItem = null;
        clearOverlayMessage();
    }
});

// Place item on click
document.addEventListener('click', event => {
    if (selectedInventoryItem && itemPreview && event.target === renderer.domElement) {
        // Create permanent item
        try {
            const createItemFunc = new Function('THREE', `
                ${selectedInventoryItem.code}
                return createItem(THREE);
            `);
            
            const placedItem = createItemFunc(THREE);
            placedItem.position.copy(itemPreview.position);
            placedItem.rotation.copy(itemPreview.rotation);
            placedItem.userData.itemData = { 
                ...selectedInventoryItem,
                id: Date.now().toString(36) + Math.random().toString(36).substr(2, 5) // generate unique ID
            };
            
            scene.add(placedItem);
            
            // Save to world database
            saveWorldObject(placedItem);
            
            // Add to local worldObjects
            worldObjects[placedItem.userData.itemData.id] = placedItem;
            
            // Clear selection state
            scene.remove(itemPreview);
            itemPreview = null;
            selectedInventoryItem = null;
            clearOverlayMessage();
            
            showOverlayMessage('Item placed successfully!', 2000);
        } catch (error) {
            console.error('Error placing item:', error);
            alert('Failed to place item');
        }
    }
});

// Update item preview position
function updateItemPreviewPosition() {
    if (!itemPreview || !localPlayer) return;
    
    // Raycasting to find ground position
    const raycaster = new THREE.Raycaster();
    const forward = new THREE.Vector3(0, 0, -1);
    forward.applyQuaternion(camera.quaternion);
    
    // Position about 5 units in front of the player
    const rayStart = new THREE.Vector3();
    rayStart.copy(localPlayer.position);
    rayStart.y += 1; // Start a bit above the ground
    
    raycaster.set(rayStart, forward);
    
    // Check for intersection with ground chunks
    const intersects = [];
    for (const key in loadedChunks) {
        const chunk = loadedChunks[key];
        const result = raycaster.intersectObject(chunk, false);
        if (result.length > 0) {
            intersects.push(...result);
        }
    }
    
    // Place preview at the closest intersection point
    if (intersects.length > 0) {
        intersects.sort((a, b) => a.distance - b.distance);
        
        // Position object slightly above the ground
        const pos = intersects[0].point;
        itemPreview.position.set(pos.x, pos.y + 0.01, pos.z);
        
        // Make the item face the player
        const direction = new THREE.Vector3();
        direction.subVectors(camera.position, pos).normalize();
        direction.y = 0; // Only rotate around y-axis
        
        if (direction.length() > 0) {
            itemPreview.rotation.y = Math.atan2(direction.x, direction.z);
        }
    }
}

// Save and load world objects
function saveWorldObject(object) {
    const objectData = {
        id: object.userData.itemData.id,
        name: object.userData.itemData.name,
        description: object.userData.itemData.description,
        code: object.userData.itemData.code,
        position: {
            x: object.position.x,
            y: object.position.y,
            z: object.position.z
        },
        rotation: {
            y: object.rotation.y
        },
        placedBy: room.party.client.username,
        placedAt: Date.now()
    };
    
    room.send({
        type: 'placeWorldObject',
        objectData
    });
}

async function loadWorldObjects() {
    // Fetch world objects from collection
    room.collection('worldObject').subscribe(objects => {
        // Process all world objects
        objects.forEach(objectData => {
            // Skip if we already have this object
            if (worldObjects[objectData.id]) return;
            
            try {
                // Create the object
                const createItemFunc = new Function('THREE', `
                    ${objectData.code}
                    return createItem(THREE);
                `);
                
                const worldItem = createItemFunc(THREE);
                worldItem.position.set(
                    objectData.position.x,
                    objectData.position.y,
                    objectData.position.z
                );
                worldItem.rotation.y = objectData.rotation.y;
                worldItem.userData.itemData = objectData;
                worldItem.userData.dbId = objectData.id;
                
                scene.add(worldItem);
                worldObjects[objectData.id] = worldItem;
            } catch (error) {
                console.error('Error loading world object:', error);
            }
        });
    });
}

// Object interaction
const raycaster = new THREE.Raycaster();
const mouse = new THREE.Vector2();

document.addEventListener('mousemove', event => {
    // Calculate mouse position in normalized device coordinates
    mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;
});

// Check for hover over placed objects
function checkObjectInteraction() {
    if (selectedInventoryItem) return;
    
    raycaster.setFromCamera(mouse, camera);
    
    // Create array of objects to check
    const objectsToCheck = Object.values(worldObjects);
    
    const intersects = raycaster.intersectObjects(objectsToCheck, true);
    
    // Clear any previous hover effects
    Object.values(worldObjects).forEach(obj => {
        obj.traverse(child => {
            if (child.isMesh && child._originalEmissive) {
                child.material.emissive.copy(child._originalEmissive);
            }
        });
    });
    
    // If hovering over an object, add highlight
    if (intersects.length > 0) {
        const object = intersects[0].object;
        let rootObject = object;
        
        // Find the root object that has the userData we need
        while (rootObject.parent && !rootObject.userData.itemData) {
            rootObject = rootObject.parent;
        }
        
        if (rootObject.userData.itemData) {
            // Add hover effect to the intersected object
            if (object.isMesh) {
                if (!object._originalEmissive) {
                    object._originalEmissive = object.material.emissive.clone();
                }
                object.material.emissive.set(0x555555);
                
                // Show tooltip
                showObjectTooltip(rootObject.userData.itemData, event);
                
                document.body.style.cursor = 'pointer';
                return;
            }
        }
    }
    
    // Hide tooltip if not hovering over object
    hideObjectTooltip();
    document.body.style.cursor = 'default';
}

// Object tooltip
const objectTooltip = document.createElement('div');
objectTooltip.style.position = 'fixed';
objectTooltip.style.padding = '10px';
objectTooltip.style.background = 'rgba(0,0,0,0.7)';
objectTooltip.style.color = 'white';
objectTooltip.style.borderRadius = '5px';
objectTooltip.style.zIndex = '100';
objectTooltip.style.pointerEvents = 'none';
objectTooltip.style.display = 'none';
document.body.appendChild(objectTooltip);

function showObjectTooltip(itemData, event) {
    objectTooltip.innerHTML = `
        <div><strong>${itemData.name}</strong></div>
        <div>Created by: ${itemData.placedBy || 'Unknown'}</div>
        <div><small>Click to pick up</small></div>
    `;
    objectTooltip.style.display = 'block';
    objectTooltip.style.left = `${event.clientX + 10}px`;
    objectTooltip.style.top = `${event.clientY + 10}px`;
}

function hideObjectTooltip() {
    objectTooltip.style.display = 'none';
}

// Pick up object on click
document.addEventListener('click', event => {
    if (selectedInventoryItem) return;
    
    raycaster.setFromCamera(mouse, camera);
    const objectsToCheck = Object.values(worldObjects);
    const intersects = raycaster.intersectObjects(objectsToCheck, true);
    
    if (intersects.length > 0) {
        const object = intersects[0].object;
        let rootObject = object;
        
        // Find the root object
        while (rootObject.parent && !rootObject.userData.itemData) {
            rootObject = rootObject.parent;
        }
        
        if (rootObject.userData.itemData) {
            // Add to inventory
            inventory.push({
                name: rootObject.userData.itemData.name,
                description: rootObject.userData.itemData.description,
                code: rootObject.userData.itemData.code,
                created: Date.now()
            });
            
            // Save inventory
            localStorage.setItem('playerInventory', JSON.stringify(inventory));
            
            // Remove from world
            scene.remove(rootObject);
            delete worldObjects[rootObject.userData.itemData.id];
            
            // If it came from the database, delete it
            if (rootObject.userData.dbId) {
                room.send({
                    type: 'removeWorldObject',
                    objectId: rootObject.userData.dbId
                });
            }
            
            // Update UI
            updateInventoryUI();
            showOverlayMessage('Item added to inventory!', 2000);
        }
    }
});

// Handle incoming messages
room.onmessage = async (event) => {
    const data = event.data;
    
    switch (data.type) {
        case 'connected':
            console.log(`Player connected: ${data.username} (${data.clientId})`);
            // Our presence data will be auto-shared with the new player
            break;
            
        case 'disconnected':
            console.log(`Player disconnected: ${data.username || "unknown"} (${data.clientId})`);
            if (players[data.clientId]) {
                scene.remove(players[data.clientId]);
                delete players[data.clientId];
            }
            break;
            
        case 'playerMove':
            if (data.clientId !== room.party.client.id && players[data.clientId]) {
                players[data.clientId].position.set(
                    data.position.x,
                    data.position.y,
                    data.position.z
                );
                players[data.clientId].rotation.y = data.rotation.y;
            }
            break;
            
        case 'chatMessage':
            const chatUsername = data.username || ((room.party.peers[data.clientId] && room.party.peers[data.clientId].username) || "unknown");
            if (data.clientId !== room.party.client.id) {
                if (players[data.clientId]) {
                    showChatBubble(chatUsername, data.message, players[data.clientId]);
                }
            }
            break;
            
        case 'characterUpdated': {
          // Safely retrieve the sender's username – if not provided, check the peers, or default to "unknown"
          const senderUsername = data.username || ((room.party.peers[data.clientId] && room.party.peers[data.clientId].username) || "unknown");
          console.log(`Received character update from ${senderUsername} (${data.clientId})`);
          if (data.clientId !== room.party.client.id) {
            if (players[data.clientId]) {
              scene.remove(players[data.clientId]);
            }
            const newCharacter = createCharacterFromCode(data.code, data.clientId, senderUsername);
            if (!newCharacter) {
              // Fallback to loading from the database if direct creation fails
              loadPlayerCharacter(data.clientId, senderUsername);
            }
          }
          break;
        }
            
        case 'placeWorldObject':
            // Save the object to the database if we are the host
            if (data.clientId === room.party.client.id) {
                try {
                    await room.collection('worldObject').create({
                        id: data.objectData.id,
                        name: data.objectData.name,
                        description: data.objectData.description,
                        code: data.objectData.code,
                        position: data.objectData.position,
                        rotation: data.objectData.rotation,
                        placedBy: data.objectData.placedBy,
                        placedAt: data.objectData.placedAt
                    });
                } catch (error) {
                    console.error('Error saving world object:', error);
                }
            }
            break;
            
        case 'removeWorldObject':
            // Remove from database if we are the host
            if (data.clientId === room.party.client.id) {
                try {
                    // Find the record with matching objectId
                    const objects = room.collection('worldObject').filter({ id: data.objectId }).getList();
                    
                    if (objects && objects.length > 0) {
                        await room.collection('worldObject').delete(objects[0].id);
                    }
                } catch (error) {
                    console.error('Error removing world object:', error);
                }
            }
            break;
            
        default:
            console.log("Received event:", data);
            break;
    }
};

// Initialize
async function init() {
    createGround();
    
    // Populate initial chunks around origin
    for (let x = -renderDistance; x <= renderDistance; x++) {
        for (let z = -renderDistance; z <= renderDistance; z++) {
            generateTerrainChunk(x, z);
        }
    }
    
    // Create local player with default character
    localPlayer = createDefaultCharacter(room.party.client.username);
    
    // Add local player to scene
    scene.add(localPlayer);
    
    // Position camera behind player
    camera.position.set(0, 1.8 * 0.7 + 1, 5);
    controls.target.set(0, 1.8 * 0.7, 0);
    
    // Initialize presence data
    if (room.open) {
        room.party.updatePresence({
            characterCode: null, // No custom character yet
            position: { x: 0, y: 0, z: 0 },
            rotation: { y: 0 }
        });
    }
    
    // Update inventory UI
    updateInventoryUI();
    
    animate();
}

init();

// Resize handler for OrbitControls
window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
});