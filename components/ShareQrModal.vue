<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { AlertTriangle, Check, Copy, QrCode, ShieldCheck, X } from 'lucide-vue-next';
import { checkShareUrl, fitsQrPayloadForShare, type ShareBlockReason } from '../utils/shareUrl';
import { QR_QUIET_ZONE_MODULES, computeQrLayout, encodeQrMatrix } from '../utils/shareQr';
import { pushToast } from '../app/state';
import { t } from '../i18n';

const props = defineProps<{ url: string; title?: string; domain?: string }>();
const emit = defineEmits<{ close: [] }>();

const canvasRef = ref<HTMLCanvasElement | null>(null);
const cardRef = ref<HTMLElement | null>(null);
const useOriginal = ref(false);
const copied = ref(false);
const renderFailed = ref(false);

const check = computed(() => checkShareUrl(props.url));

const effectiveUrl = computed(() => {
  if (!check.value.ok) return check.value.original;
  return useOriginal.value ? check.value.original : check.value.url;
});

const removedCount = computed(() => (check.value.ok ? check.value.removedParams.length : 0));
/** 原始链接可能比清理后长得多，切回原始链接只在它自己还能扫得动时才提供。 */
const canUseOriginal = computed(() => (check.value.ok ? fitsQrPayloadForShare(check.value.original) : false));
const headingTitle = computed(() => props.title?.trim() || props.domain?.trim() || effectiveUrl.value);
const hintText = computed(() => (check.value.ok ? t('shareQr.hint') : t('shareQr.blockedHint')));

const blockedText = computed(() => {
  if (check.value.ok) return '';
  const reasons: Record<ShareBlockReason, string> = {
    empty: t('shareQr.blockedEmpty'),
    unsupportedProtocol: t('shareQr.blockedProtocol'),
    internalHost: t('shareQr.blockedInternal'),
    tooLong: t('shareQr.blockedTooLong'),
  };
  return reasons[check.value.reason];
});

/** 按整数像素绘制模块，避免高分屏与缩放下的边缘模糊。 */
function drawQr(): void {
  const canvas = canvasRef.value;
  if (!canvas || !check.value.ok) return;

  const matrix = encodeQrMatrix(effectiveUrl.value);
  const ctx = canvas.getContext('2d');
  renderFailed.value = !matrix || !ctx;
  if (!matrix || !ctx) return;

  const { cell, cssSize } = computeQrLayout(matrix.moduleCount);
  const side = matrix.moduleCount + QR_QUIET_ZONE_MODULES * 2;
  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
  const deviceCell = Math.max(1, Math.round(cell * dpr));
  const deviceSize = deviceCell * side;

  canvas.width = deviceSize;
  canvas.height = deviceSize;
  canvas.style.width = `${cssSize}px`;
  canvas.style.height = `${cssSize}px`;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, deviceSize, deviceSize);
  ctx.fillStyle = '#000000';
  for (let row = 0; row < matrix.moduleCount; row += 1) {
    const line = matrix.rows[row]!;
    for (let col = 0; col < matrix.moduleCount; col += 1) {
      if (!line[col]) continue;
      ctx.fillRect((col + QR_QUIET_ZONE_MODULES) * deviceCell, (row + QR_QUIET_ZONE_MODULES) * deviceCell, deviceCell, deviceCell);
    }
  }
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 落到下方 execCommand 兜底
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    return done;
  } catch {
    return false;
  }
}

let copiedTimer = 0;

async function copyLink(): Promise<void> {
  const ok = await writeClipboard(effectiveUrl.value);
  if (!ok) {
    pushToast('error', t('shareQr.copyFailed'));
    return;
  }
  copied.value = true;
  pushToast('success', t('shareQr.copied'));
  window.clearTimeout(copiedTimer);
  copiedTimer = window.setTimeout(() => {
    copied.value = false;
  }, 2000);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape') return;
  event.stopPropagation();
  emit('close');
}

watch(effectiveUrl, () => {
  void nextTick(drawQr);
});

onMounted(() => {
  void nextTick(drawQr);
  window.addEventListener('keydown', onKeydown);
  cardRef.value?.focus();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  window.clearTimeout(copiedTimer);
  const canvas = canvasRef.value;
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
});
</script>

<template>
  <Teleport to="body">
    <div
      class="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
      :aria-label="t('shareQr.title')"
      @click.self="emit('close')"
    >
      <div ref="cardRef" class="w-full max-w-sm overflow-hidden rounded-2xl bg-white shadow-2xl ring-1 ring-slate-900/5" tabindex="-1">
        <div class="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div class="min-w-0">
            <h2 class="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <QrCode class="h-4 w-4 text-slate-500" />{{ t('shareQr.title') }}
            </h2>
            <p class="mt-0.5 truncate text-xs text-slate-400" :title="headingTitle">{{ headingTitle }}</p>
          </div>
          <button
            class="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            :aria-label="t('shareQr.closeAria')"
            @click="emit('close')"
          >
            <X class="h-4 w-4" />
          </button>
        </div>

        <div class="px-5 py-4">
          <template v-if="check.ok">
            <div class="flex justify-center">
              <canvas
                ref="canvasRef"
                class="block rounded-lg ring-1 ring-slate-100"
                style="image-rendering: pixelated"
                role="img"
                :aria-label="t('shareQr.canvasAria', { url: effectiveUrl })"
              />
            </div>
            <p v-if="renderFailed" class="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-amber-600">
              <AlertTriangle class="mt-px h-3.5 w-3.5 shrink-0" />{{ t('shareQr.renderFailed') }}
            </p>
          </template>

          <div v-else class="flex flex-col items-center gap-2 py-6 text-center">
            <AlertTriangle class="h-7 w-7 text-amber-500" />
            <p class="text-sm leading-relaxed text-slate-600">{{ blockedText }}</p>
          </div>

          <p class="mt-3 line-clamp-2 break-all rounded-lg bg-slate-50 px-3 py-2 text-[11px] leading-[1.6] text-slate-500" :title="effectiveUrl">
            {{ effectiveUrl }}
          </p>

          <div v-if="check.ok && removedCount" class="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>{{ t('shareQr.strippedParams', { n: removedCount }) }}</span>
            <button v-if="canUseOriginal" class="text-blue-600 hover:underline" @click="useOriginal = !useOriginal">
              {{ useOriginal ? t('shareQr.useCleaned') : t('shareQr.useOriginal') }}
            </button>
            <span v-else>{{ t('shareQr.originalTooLong') }}</span>
          </div>

          <p class="mt-3 flex items-start gap-1.5 rounded-lg bg-slate-50 px-3 py-2 text-[11px] leading-[1.7] text-slate-500">
            <ShieldCheck class="mt-px h-3.5 w-3.5 shrink-0 text-slate-400" />{{ hintText }}
          </p>
        </div>

        <div class="flex items-center justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button class="btn-secondary !py-1.5 !text-xs" @click="copyLink">
            <Check v-if="copied" class="h-3.5 w-3.5" />
            <Copy v-else class="h-3.5 w-3.5" />
            {{ copied ? t('shareQr.copiedShort') : t('shareQr.copy') }}
          </button>
          <button class="btn-secondary !py-1.5 !text-xs" @click="emit('close')">{{ t('common.close') }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
