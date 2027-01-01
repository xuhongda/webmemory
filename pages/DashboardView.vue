<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { RefreshCw, Upload, ArrowUpRight } from 'lucide-vue-next';
import type { DashboardInsightData, InsightCard as InsightCardModel, TopicBundle } from '../types';
import { insightService } from '../services/insightService';
import { importBrowserHistory } from '../services/browserImportService';
import { historyService } from '../services/historyService';
import { discoveryService } from '../services/discoveryService';
import { followingService } from '../services/followingService';
import { openOriginalUrl, pushToast, refreshTick } from '../app/state';
import { formatDuration } from '../utils/format';
import { intlLocale, t } from '../i18n';
import InsightCard from '../components/InsightCard.vue';
import TopicDetailModal from '../components/TopicDetailModal.vue';

const router = useRouter();
const data = ref<DashboardInsightData | null>(null);
const loading = ref(true);
const rebuilding = ref(false);
const recordingEnabled = ref(true);
const dismissedCount = ref(0);
const showFullDigest = ref(false);

const importModalOpen = ref(false);
const importDays = ref<number | null>(90);
const importing = ref(false);
const importResultText = ref('');
const selectedBundle = ref<TopicBundle | null>(null);

const externalRecCount = ref(0);
const followingCount = ref(0);

const greeting = computed(() => {
  const h = new Date().getHours();
  if (h < 6) return t('dash.greetingNight');
  if (h < 11) return t('dash.greetingMorning');
  if (h < 14) return t('dash.greetingNoon');
  if (h < 18) return t('dash.greetingAfternoon');
  return t('dash.greetingEvening');
});

const dateLabel = computed(() =>
  new Intl.DateTimeFormat(intlLocale.value, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' }).format(new Date()),
);

const leadCards = computed(() => {
  if (!data.value) return [];
  const nonNoise = data.value.cards.filter((c) => c.type !== 'noise');
  return (nonNoise.length > 0 ? nonNoise : data.value.cards).slice(0, 4);
});

const shiftByKey = computed(() => {
  const map = new Map<string, DashboardInsightData['activity']['interestShifts'][number]>();
  for (const item of data.value?.activity.interestShifts ?? []) map.set(item.topicKey, item);
  return map;
});

const reviewPages = computed(() => {
  if (!data.value) return [];
  const seen = new Set<string>();
  const pages: Array<{ url: string; title: string; domain: string; lastVisitTime: number; valueScore: number }> = [];
  const all = data.value.topics.flatMap((b) => b.pages).sort((a, b) => b.valueScore - a.valueScore || b.lastVisitTime - a.lastVisitTime);
  for (const p of all) {
    if (p.isSearchPage || seen.has(p.canonicalUrl)) continue;
    seen.add(p.canonicalUrl);
    pages.push(p);
    if (pages.length >= 5) break;
  }
  return pages;
});

function trendText(key: string): { text: string; color: string } {
  const shift = shiftByKey.value.get(key);
  if (!shift) return { text: t('dash.trendKeep'), color: 'text-[#64748B]' };
  if (shift.direction === 'new') return { text: t('dash.trendNew'), color: 'text-[#3B6EC9]' };
  if (shift.direction === 'rising') return { text: t('dash.trendRising'), color: 'text-[#56846B]' };
  if (shift.direction === 'cooling') return { text: t('dash.trendCooling'), color: 'text-[#64748B]' };
  return { text: t('dash.trendKeep'), color: 'text-[#475569]' };
}

function formatLastVisit(ts: number): string {
  const days = Math.floor((Date.now() - ts) / 86_400_000);
  if (days <= 0) return t('common.today');
  if (days === 1) return t('common.yesterday');
  if (days < 30) return t('common.daysAgo', { n: days });
  const d = new Date(ts);
  return t('common.monthDay', { m: d.getMonth() + 1, d: d.getDate() });
}

let requestId = 0;
async function load(forceRebuild = false) {
  const current = ++requestId;
  if (forceRebuild) rebuilding.value = true;
  try {
    const [result, settings, dismissed] = await Promise.all([
      insightService.getDashboardData(forceRebuild),
      historyService.getSettings(),
      insightService.getDismissedCount(),
    ]);
    if (current !== requestId) return;
    data.value = result;
    recordingEnabled.value = settings.recordingEnabled;
    dismissedCount.value = dismissed;
    if (selectedBundle.value) {
      selectedBundle.value = result.topics.find((b) => b.topic.key === selectedBundle.value!.topic.key) ?? selectedBundle.value;
    }
  } catch (err) {
    if (current === requestId) pushToast('error', t('dash.loadFailed', { msg: err instanceof Error ? err.message : String(err) }));
  } finally {
    if (current === requestId) {
      loading.value = false;
      rebuilding.value = false;
    }
  }

  try {
    const [recCount, followingOverview] = await Promise.all([
      discoveryService.getRecommendationCount(),
      followingService.getOverview(1),
    ]);
    if (current !== requestId) return;
    externalRecCount.value = recCount;
    followingCount.value = followingOverview.items.filter((item) => item.enabled).length;
  } catch {
    // 轻量摘要计数失败不影响核心简报。
  }
}

function openTopic(bundle: TopicBundle) {
  selectedBundle.value = data.value?.topics.find((b) => b.topic.key === bundle.topic.key) ?? bundle;
}

function onCardAction(card: InsightCardModel) {
  if (card.type === 'noise') {
    void router.push({ path: '/history', query: { mode: 'topic' } });
    return;
  }
  if (card.urls[0]) openOriginalUrl(card.urls[0].url);
}

async function restoreDismissed() {
  await insightService.restoreDismissedTopics();
  await load(true);
}

async function runImportBrowserHistory() {
  if (importing.value) return;
  importing.value = true;
  importResultText.value = '';
  try {
    const result = await importBrowserHistory(importDays.value);
    importResultText.value = t('dash.importResultSummary', { fetched: result.fetched, valid: result.valid, added: result.added, updated: result.updated, skipped: result.skippedExcluded });
    pushToast('success', t('dash.importToast', { fetched: result.fetched }), 6000);
    await load(true);
  } catch (err) {
    importResultText.value = err instanceof Error ? err.message : String(err);
    pushToast('error', t('dash.importFailed', { msg: importResultText.value }), 6000);
  } finally {
    importing.value = false;
  }
}

watch(refreshTick, () => void load(false));
onMounted(() => void load(false));
onUnmounted(() => {
  requestId += 1;
});
</script>

<template>
  <div class="space-y-[36px]">
    <header class="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 class="page-title">{{ t('dash.title') }}</h1>
        <p class="mt-2 text-[14px] leading-[1.8] text-[#475569]">{{ t('dash.subtitle', { greeting, date: dateLabel }) }}</p>
      </div>
      <div class="flex items-center gap-3">
        <button class="btn-secondary" :disabled="rebuilding" @click="load(true)">
          <RefreshCw class="h-3.5 w-3.5" :stroke-width="1.75" :class="{ 'animate-spin': rebuilding }" />
          {{ rebuilding ? t('dash.analyzing') : t('dash.reanalyze') }}
        </button>
        <button class="btn-secondary" @click="importModalOpen = true; importResultText = ''">
          <Upload class="h-3.5 w-3.5" :stroke-width="1.75" />{{ t('dash.importHistory') }}
        </button>
      </div>
    </header>

    <div v-if="!recordingEnabled" class="border-l-2 border-[#B7864E] bg-[#F7F2EA] px-4 py-3 text-[13px] text-[#845D33]">
      {{ t('dash.pausedPre') }}<RouterLink to="/settings" class="underline underline-offset-2">{{ t('dash.pausedLink') }}</RouterLink>{{ t('dash.pausedPost') }}
    </div>

    <div v-if="loading && !data" class="py-16 text-center text-[14px] text-[#64748B]">{{ t('dash.loadingFootprints') }}</div>

    <template v-if="data">
      <section class="card !p-6" :aria-label="t('dash.overviewAria')" data-activity-brief>
        <div class="flex flex-wrap items-start justify-between gap-3">
          <p class="max-w-3xl text-[15px] leading-[1.8] text-[#1E293B]">{{ data.activity.headline }}</p>
          <span v-if="data.stale" class="tag-muted">{{ t('dash.staleResult') }}</span>
        </div>

        <dl class="mt-5 flex flex-wrap gap-x-14 gap-y-4">
          <div>
            <dt class="text-[12px] text-[#475569]">{{ t('dash.todayBrowsing') }}</dt>
            <dd class="mt-1 text-[26px] leading-[1.3] font-semibold text-[#1E293B]" style="font-variant-numeric: tabular-nums">
              {{ data.activity.todayPageCount }} <span class="text-[12px] font-normal text-[#475569]">{{ t('dash.pagesUnit') }}</span>
            </dd>
          </div>
          <div>
            <dt class="text-[12px] text-[#475569]">{{ t('dash.todayDwell') }}</dt>
            <dd class="mt-1 text-[26px] leading-[1.3] font-semibold text-[#1E293B]">
              {{ data.activity.todayDwellMs >= 60_000 ? formatDuration(data.activity.todayDwellMs) : t('dash.lessThanMin') }}
            </dd>
          </div>
          <div>
            <dt class="text-[12px] text-[#475569]">{{ t('dash.activeTopics7d') }}</dt>
            <dd class="mt-1 text-[26px] leading-[1.3] font-semibold text-[#1E293B]" style="font-variant-numeric: tabular-nums">
              {{ data.activity.activeTopicCount }} <span class="text-[12px] font-normal text-[#475569]">{{ t('dash.topicUnit') }}</span>
            </dd>
          </div>
        </dl>

        <div class="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[#EEF3F8] pt-4 text-[12px] text-[#64748B]">
          <span>{{ t('dash.summaryLine', { topics: data.metrics.topicCount, pages: data.metrics.nonSearchCanonicalCount ?? data.metrics.canonicalPageCount }) }}</span>
          <button class="btn-secondary !h-7 !text-[12px]" :aria-expanded="showFullDigest" data-action="toggle-digest-detail" @click="showFullDigest = !showFullDigest">
            {{ showFullDigest ? t('dash.hideDigest') : t('dash.showDigest') }}
          </button>
        </div>
        <p v-if="showFullDigest" class="mt-3 max-w-3xl whitespace-pre-line rounded-lg bg-[#F8FAFC] px-4 py-3 text-[13px] leading-[1.8] text-[#475569]">{{ data.digest.summary }}</p>
      </section>

      <section class="space-y-4" :aria-label="t('dash.topicsAria')">
        <div class="flex flex-wrap items-center justify-between gap-4">
          <h2 class="section-title">{{ t('dash.recentTopics') }}</h2>
          <RouterLink :to="{ path: '/history', query: { mode: 'topic' } }" class="btn-secondary !h-8 !text-[12px]">{{ t('dash.allTopics') }}</RouterLink>
        </div>

        <div v-if="data.topics.length" class="divide-y divide-[#E8EEF5] rounded-[12px] border border-[#E8EEF5] bg-white px-5">
          <div
            v-for="bundle in data.topics.slice(0, 4)"
            :key="bundle.topic.key"
            class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 py-4"
            data-topic-card
            data-interest-shift
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 class="article-title">{{ bundle.topic.title }}</h3>
                <span class="text-[12px]" :class="trendText(bundle.topic.key).color">{{ trendText(bundle.topic.key).text }}</span>
              </div>
              <p class="mt-1 text-[12px] text-[#64748B]">
                {{ t('dash.topicPages', { n: bundle.pages.length }) }} · {{ bundle.topic.keywords.slice(0, 4).join(' / ') }}
              </p>
            </div>
            <button class="btn-soft shrink-0 !h-8 !text-[12px]" :aria-label="t('topicCard.detail')" @click="openTopic(bundle)">{{ t('dash.topicDetail') }}</button>
          </div>
        </div>
        <div v-else class="border-t border-b border-[#E8EEF5] py-10 text-center text-[14px] text-[#475569]">
          <p>{{ t('dash.noTopics') }}</p>
          <button class="btn-secondary mt-4" @click="importModalOpen = true">{{ t('dash.importBrowserHistory') }}</button>
        </div>

        <p v-if="dismissedCount > 0" class="text-[12px] text-[#64748B]">
          {{ t('dash.reducedCount', { n: dismissedCount }) }} ·
          <button class="text-[#3B6EC9] hover:underline" @click="restoreDismissed">{{ t('dash.restoreAll') }}</button>
        </p>
      </section>

      <section v-if="leadCards.length" class="space-y-5" :aria-label="t('dash.leadsTitle')">
        <div class="flex items-baseline justify-between gap-4">
          <h2 class="section-title">{{ t('dash.leadsTitle') }}</h2>
          <span class="text-[12px] text-[#64748B]">{{ t('dash.leadsSub') }}</span>
        </div>
        <div class="grid grid-cols-1 gap-5 md:grid-cols-2">
          <InsightCard v-for="card in leadCards" :key="card.type" :card="card" @action="onCardAction" @changed="load(false)" />
        </div>
      </section>

      <section v-if="reviewPages.length" class="space-y-4" :aria-label="t('dash.reviewTitle')">
        <h2 class="section-title">{{ t('dash.reviewTitle') }}</h2>
        <div class="rounded-[12px] border border-[#E8EEF5] bg-white px-5">
          <ul class="divide-y divide-[#E8EEF5]">
            <li v-for="page in reviewPages" :key="page.url">
              <button
                class="group flex w-full items-center justify-between gap-6 py-3.5 text-left"
                :title="page.url"
                @click="openOriginalUrl(page.url)"
              >
                <div class="min-w-0">
                  <div class="truncate text-[14px] text-[#1E293B] transition-colors group-hover:text-[#3B6EC9]">{{ page.title }}</div>
                  <div class="mt-0.5 text-[12px] text-[#64748B]">{{ page.domain }}</div>
                </div>
                <span class="shrink-0 text-[12px] text-[#64748B]">{{ formatLastVisit(page.lastVisitTime) }}</span>
              </button>
            </li>
          </ul>
        </div>
      </section>

      <footer class="flex flex-wrap items-center justify-between gap-4 rounded-[12px] border border-[#DCE8FC] bg-[#F4F8FE] px-5 py-4" data-discovery-entry>
        <div>
          <p class="text-[14px] font-medium text-[#1E293B]">{{ t('dash.footerTitle') }}</p>
          <p class="mt-0.5 text-[12px] text-[#64748B]">{{ t('dash.footerStats', { rec: externalRecCount, follow: followingCount }) }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <RouterLink :to="{ path: '/discover', query: { tab: 'following' } }" class="btn-secondary" data-link="open-following">{{ t('dash.followingUpdates') }}</RouterLink>
          <RouterLink to="/discover" class="btn-primary" data-link="open-discover">
            {{ t('dash.goDiscover') }} <ArrowUpRight class="h-3.5 w-3.5" :stroke-width="1.75" />
          </RouterLink>
        </div>
      </footer>
    </template>

    <TopicDetailModal v-if="selectedBundle" :bundle="selectedBundle" @close="selectedBundle = null" @changed="load(true)" />

    <div v-if="importModalOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" role="dialog" aria-modal="true" :aria-label="t('dash.importBrowserHistory')">
      <div class="w-full max-w-md rounded-[10px] border border-[#E8EEF5] bg-white p-6" style="box-shadow: 0 12px 32px rgba(37,37,37,0.08)">
        <h3 class="section-title">{{ t('dash.importModalTitle') }}</h3>
        <p class="mt-2 text-[13px] leading-[1.8] text-[#475569]">
          {{ t('dash.importModalDesc') }}
        </p>
        <label class="mt-4 flex items-center justify-between text-[13px] text-[#475569]">
          {{ t('dash.importRange') }}
          <select v-model="importDays" class="input !w-32 !text-[13px]">
            <option :value="30">{{ t('dash.last30Days') }}</option>
            <option :value="90">{{ t('dash.last90Days') }}</option>
            <option :value="365">{{ t('dash.lastYear') }}</option>
            <option :value="null">{{ t('dash.allHistory') }}</option>
          </select>
        </label>
        <p v-if="importResultText" class="mt-3 rounded-md bg-[#F3F6FB] px-3 py-2 text-[12px] leading-[1.8] text-[#5E5D56]" role="status">{{ importResultText }}</p>
        <div class="mt-6 flex justify-end gap-2">
          <button class="btn-secondary" :disabled="importing" @click="importModalOpen = false">{{ t('common.close') }}</button>
          <button class="btn-primary" :disabled="importing" @click="runImportBrowserHistory">{{ importing ? t('dash.importing') : t('dash.startImport') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
