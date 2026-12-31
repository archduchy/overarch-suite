"""What Roblox allows for a mesh and its pictures, and the own budgets. Every limit with its source and the day it was looked up."""
LIMITS = {
    "looked_up": "2026-12-30",
    "mesh_triangles": {"most": 20000, "source": "https://create.roblox.com/docs/art/modeling/specifications", "words": "Roblox: at most 20,000 triangles in one mesh"},
    "mesh_budget": {"most": 10000, "source": "own budget", "words": "own budget: 10,000 triangles in one mesh"},
    "file_bytes": {"most": 20971520, "source": "Roblox Open Cloud, checked 2026-11-19", "words": "upload: at most 20 MB"},
    "upload_kinds": {"most": ["fbx", "glb", "gltf"], "source": "Roblox Open Cloud, checked 2026-11-19", "words": "upload by Open Cloud takes fbx, glb, gltf; Studio's importer also obj"},
    "texture_side": {"most": 4096, "source": "https://create.roblox.com/docs/art/modeling/texture-specifications", "words": "Roblox: at most 4096 x 4096"},
    "texture_budget": {"most": 1024, "source": "own budget", "words": "own budget: 1024 px"},
    "texture_for_size": {"most": [[5, 256], [10, 512], [20, 1024]], "source": "https://create.roblox.com/docs/art/modeling/texture-specifications", "words": "Roblox advises 256 px for 5 x 5 studs, 512 for 10 x 10, 1024 for 20 x 20"},
    "materials": {"most": 1, "source": "https://create.roblox.com/docs/art/modeling/texture-specifications", "words": "Roblox: one material for one mesh"},
    "uv": {"most": 1, "source": "https://create.roblox.com/docs/art/modeling/texture-specifications", "words": "Roblox: UVs within 0 to 1, one set"},
    "bones": {"most": 4, "source": "https://create.roblox.com/docs/art/modeling/specifications", "words": "Roblox: at most 4 bones on one point"},
    "closed": {"most": 0, "source": "https://create.roblox.com/docs/art/modeling/specifications", "words": "Roblox: meshes are watertight, without holes or backfaces"},
    "parts": {"most": [15000, 60000], "source": "own rule of thumb for a whole place", "words": "rule of thumb for a whole place: 15,000 parts on phones, 60,000 on a PC"},
    "flicker_gap": {"most": 0.01, "source": "own rule of thumb; the notes on earlier games name 0.01 studs for a close look and 0.05 to 0.15 for maps seen from far off", "words": "own rule of thumb: surfaces nearer than 0.01 studs flicker"},
    "pivot": {"most": 0, "source": "https://create.roblox.com/docs/studio/importer", "words": "Studio's importer sets the pivot to the file's zero point by default (Set Pivot to Scene Origin)"},
    "collision": {"most": 0, "source": "https://create.roblox.com/docs/parts/meshes", "words": "CollisionFidelity: Box, Hull, Default, PreciseConvexDecomposition"},
}
