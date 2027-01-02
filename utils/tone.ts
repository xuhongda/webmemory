export type Tone = 'blue' | 'green' | 'amber' | 'cyan';

const TONES: readonly Tone[] = ['blue', 'green', 'amber', 'cyan'];

/** 同一域名/来源稳定映射到低饱和分类色，避免每次渲染颜色跳动。 */
export function toneFor(value: string | undefined | null): Tone {
  const source = (value ?? '').trim().toLowerCase();
  if (!source) return 'blue';
  let hash = 0;
  for (let i = 0; i < source.length; i += 1) {
    hash = (hash * 31 + source.charCodeAt(i)) >>> 0;
  }
  return TONES[hash % TONES.length] ?? 'blue';
}
