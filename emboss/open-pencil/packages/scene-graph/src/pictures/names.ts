import { mapTexts } from '../lazy-images'
import { OPEN_PENCIL_PLUGIN_DATA } from '../plugin-data/fields'

/** Gives the name a picture has from now on, or null while it keeps its own. */
type Rename = (image: string) => string | null

/**
 * Renames every picture a layer's recipe names, for a file that names pictures by their bytes. A
 * recipe of a newer version is renamed too: whatever its parts are, `images` lists their pictures.
 */
export const recipeRenamer = {
  key: OPEN_PENCIL_PLUGIN_DATA.picture.key,
  rename(value: string, rename: Rename): string | null {
    const recipe = OPEN_PENCIL_PLUGIN_DATA.picture.decode(value)
    if (!recipe) return null
    const names = new Map(recipe.images.map((name) => [name, rename(name) ?? name]))
    const renamed = mapTexts(recipe, (text) => names.get(text) ?? text)
    return renamed === recipe ? null : OPEN_PENCIL_PLUGIN_DATA.picture.encode(renamed)
  }
}

/** Renames both pictures an edited one's entry names: the one shown and the one it came from. */
export const pictureOriginalRenamer = {
  key: OPEN_PENCIL_PLUGIN_DATA.pictureOriginal.key,
  rename(value: string, rename: Rename): string | null {
    const entry = OPEN_PENCIL_PLUGIN_DATA.pictureOriginal.decode(value)
    if (!entry) return null
    const image = rename(entry.image) ?? entry.image
    const original = rename(entry.original) ?? entry.original
    return image === entry.image && original === entry.original
      ? null
      : OPEN_PENCIL_PLUGIN_DATA.pictureOriginal.encode({ ...entry, image, original })
  }
}
