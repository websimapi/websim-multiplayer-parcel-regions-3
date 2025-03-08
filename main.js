// ... existing code ...

// Load world objects from database
loadWorldObjects();

// ... existing code ...

// Function to load world objects
async function loadWorldObjects() {
    // Fetch world objects from collection
    room.collection('worldObject', {
        json: true,
    }).subscribe(objects => {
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

// ... existing code ...