import * as THREE from 'three';

export function createPlayerModel(three, username) {
    const playerGroup = new three.Group();
    
    // Create a simple avatar body
    const bodyGeometry = new three.CapsuleGeometry(0.3 * 0.7, 1.2 * 0.7, 4, 8);
    
    // Generate consistent color from username
    const hash = username.split('').reduce((a, b) => {
        a = ((a << 5) - a) + b.charCodeAt(0);
        return a & a;
    }, 0);
    const color = new three.Color(Math.abs(hash) % 0xffffff);
    
    const bodyMaterial = new three.MeshStandardMaterial({ color });
    const body = new three.Mesh(bodyGeometry, bodyMaterial);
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
    
    const texture = new three.CanvasTexture(textCanvas);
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
    
    return playerGroup;
}