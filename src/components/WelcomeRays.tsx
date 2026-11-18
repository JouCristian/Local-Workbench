import { useEffect, useRef, useState } from 'react';

const vertexSource = `#version 300 es
const vec2 corners[3] = vec2[3](vec2(-1., -1.), vec2(3., -1.), vec2(-1., 3.));
void main() { gl_Position = vec4(corners[gl_VertexID], 0., 1.); }`;

// Angular shaft noise and radial falloff adapted from React Bits Side Rays.
const fragmentSource = `#version 300 es
precision highp float;
uniform vec2 viewport;
uniform float time;
out vec4 color;
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 w = f*f*f*(f*(f*6.-15.)+10.);
  return mix(mix(hash(i),hash(i+vec2(1,0)),w.x),
             mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),w.x),w.y);
}
float shafts(float angle, float seed) {
  float u = angle * 9.;
  float sway = .13 * sin(time*.27+seed);
  float n = .7*noise(vec2(u+sway+seed,time*.12))
          + .3*noise(vec2(u*2.4+sway+seed*1.7,time*.18+3.));
  float aa = smoothstep(.1,.48,fwidth(u));
  return mix(smoothstep(.25,.77,n),.5,aa);
}
void main() {
  vec2 point = (gl_FragCoord.xy - vec2(viewport.x, viewport.y)) / viewport.y;
  vec2 ray = point - vec2(.035,.028);
  float distanceToSource = length(ray);
  float angle = atan(ray.y,ray.x)+2.54+.019*sin(time*.19);
  float first = exp(-pow((angle+.13)/.57,2.));
  float second = exp(-pow((angle-.13)/.47,2.));
  float reach = exp(-distanceToSource*2.25);
  vec3 tint = (vec3(.91,.95,1.) * first * shafts(angle,0.)
            + vec3(.54,.72,1.) * second * shafts(angle,17.)) * .74 * reach;
  tint += vec3(.87,.94,1.) * .32 * exp(-pow(distanceToSource/.21,2.));
  tint *= smoothstep(.17, .82, gl_FragCoord.y / viewport.y);
  color = vec4(tint, max(tint.r,max(tint.g,tint.b)));
}`;

function prepare(gl: WebGL2RenderingContext) {
  const program = gl.createProgram();
  if (!program) return null;
  for (const [type, source] of [
    [gl.VERTEX_SHADER, vertexSource],
    [gl.FRAGMENT_SHADER, fragmentSource],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) {
      gl.deleteProgram(program);
      return null;
    }
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    const compiled = gl.getShaderParameter(shader, gl.COMPILE_STATUS);
    if (compiled) gl.attachShader(program, shader);
    gl.deleteShader(shader);
    if (!compiled) {
      gl.deleteProgram(program);
      return null;
    }
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

export function WelcomeRays({ active }: { active: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [generation, setGeneration] = useState(0);
  useEffect(() => {
    const el = canvas.current;
    if (!el || !active) return;
    const gl = el.getContext('webgl2', {
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
    });
    const program = gl && prepare(gl);
    if (!gl || !program) return;
    const viewport = gl.getUniformLocation(program, 'viewport');
    const time = gl.getUniformLocation(program, 'time');
    const vao = gl.createVertexArray();
    let frame = 0;
    let previous = 0;
    let elapsed = 3.2;
    let lost = false;
    const resize = () => {
      const { clientWidth: width, clientHeight: height } = el;
      if (!width || !height) return;
      const scale = Math.min(0.85, Math.sqrt(480_000 / (width * height)));
      const nextWidth = Math.max(1, Math.round(width * scale));
      const nextHeight = Math.max(1, Math.round(height * scale));
      if (el.width !== nextWidth) el.width = nextWidth;
      if (el.height !== nextHeight) el.height = nextHeight;
    };
    const draw = (now: number) => {
      frame = 0;
      if (document.hidden || lost) return;
      if (now - previous >= 1000 / 60 - 1) {
        elapsed += previous ? Math.min(0.05, (now - previous) / 1000) : 0;
        previous = now;
        gl.viewport(0, 0, el.width, el.height);
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.uniform2f(viewport, el.width, el.height);
        gl.uniform1f(time, elapsed);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      frame = requestAnimationFrame(draw);
    };
    const sync = () => {
      cancelAnimationFrame(frame);
      previous = 0;
      if (!document.hidden && !lost) frame = requestAnimationFrame(draw);
    };
    const onLost = (event: Event) => {
      event.preventDefault();
      lost = true;
      sync();
    };
    const onRestored = () => setGeneration((value) => value + 1);
    const size = new ResizeObserver(resize);
    size.observe(el);
    resize();
    sync();
    el.addEventListener('webglcontextlost', onLost);
    el.addEventListener('webglcontextrestored', onRestored);
    document.addEventListener('visibilitychange', sync);
    return () => {
      size.disconnect();
      cancelAnimationFrame(frame);
      el.removeEventListener('webglcontextlost', onLost);
      el.removeEventListener('webglcontextrestored', onRestored);
      document.removeEventListener('visibilitychange', sync);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    };
  }, [active, generation]);
  return (
    <div className="welcome-rays" aria-hidden="true">
      {active && <canvas ref={canvas} />}
    </div>
  );
}
