import type { Spot } from './routeCorridor'

/** Lo que comparten las capas propias al hablar con la tarjeta gráfica. */

export type Program = { program: WebGLProgram; at: Record<string, WebGLUniformLocation | null> }

export function compile(gl: WebGL2RenderingContext, vertex: string, fragment: string): Program {
  const program = gl.createProgram()
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(`Paisaje: ${gl.getProgramInfoLog(program)}`)
  const at: Program['at'] = {}
  for (let index = 0; index < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); index += 1) {
    const { name } = gl.getActiveUniform(program, index)!
    at[name.replace('[0]', '')] = gl.getUniformLocation(program, name)
  }
  return { program, at }
}

/** Dónde está la cámara: el único punto que la matriz no sabe colocar en la pantalla. */
export function cameraOf(m: ArrayLike<number>): [x: number, y: number, z: number] {
  const rows = [0, 1, 3].map((row) => [m[row], m[4 + row], m[8 + row], -m[12 + row]])
  const solve = (column: number) => {
    const at = rows.map((row) => row.map((value, index) => index === column ? row[3] : value))
    return at[0][0] * (at[1][1] * at[2][2] - at[1][2] * at[2][1]) - at[0][1] * (at[1][0] * at[2][2] - at[1][2] * at[2][0]) + at[0][2] * (at[1][0] * at[2][1] - at[1][1] * at[2][0])
  }
  const whole = solve(-1)
  return [solve(0) / whole, solve(1) / whole, solve(2) / whole]
}

/** La matriz de MapLibre llevada a los metros de una zona. */
export function areaMatrix(matrix: ArrayLike<number>, { x, y }: Spot, perMetre: number, metreUp: number, out = new Float32Array(16)): Float32Array<ArrayBuffer> {
  for (let row = 0; row < 4; row += 1) {
    out[row] = matrix[row] * perMetre
    out[4 + row] = matrix[4 + row] * perMetre
    out[8 + row] = matrix[8 + row] * metreUp
    out[12 + row] = matrix[row] * x + matrix[4 + row] * y + matrix[12 + row]
  }
  return out
}
