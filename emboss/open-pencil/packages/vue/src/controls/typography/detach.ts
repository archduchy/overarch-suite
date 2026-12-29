import { pickBy } from 'es-toolkit/object'
import { isEqual } from 'es-toolkit/predicate'

import type { Editor } from '@open-pencil/core'
import type { SceneNode } from '@open-pencil/scene-graph'
import { faceBindingsEditedBy } from '@open-pencil/scene-graph/variables'

/**
 * Lets go of the variables that give a text's face, or its selected characters', where `change`
 * picks another by hand, as Figma detaches them. `target` is the text as the panel shows it.
 */
export function detachEditedFace(editor: Editor, target: SceneNode, change: Partial<SceneNode>) {
  const moved = pickBy(change, (value, key) => !isEqual(value, target[key as keyof SceneNode]))
  for (const field of faceBindingsEditedBy(moved)) {
    if (editor.getBoundVariableIds(target.id, field).some((id) => id !== undefined))
      editor.unbindVariable(target.id, field)
  }
}
