import { shaderAddresses, type ShaderPreset } from '@open-pencil/scene-graph/shaders'

let isHeld: (editor: object) => boolean = () => false

/**
 * Keeps shaders that load pictures from an address on their saved frame, in the documents `held`
 * says so of: drawing one tells whoever runs that address that the document is open, and where.
 */
export function holdShaderAddresses(held: (editor: object) => boolean): void {
  isHeld = held
}

/** Whether `editor`'s document may have `preset` drawn. */
export function mayDrawShader(editor: object, preset: ShaderPreset): boolean {
  return !isHeld(editor) || shaderAddresses(preset).length === 0
}
