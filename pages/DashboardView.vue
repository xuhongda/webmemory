<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { RefreshCw, Upload, ArrowUpRight } from 'lucide-vue-next';
import type { DashboardInsightData, InsightCard as InsightCardModel, TopicBundle } from '../types';
import { insightService } from '../services/insightService';
import { importBrowserHistory } from '../services/browserImportService';
import type { ImportProgress } from '../collectors/historyCollector';
import { isOperationCancelled } from '../utils/abort';
import { discoveryService } from '../services/discoveryService';
import { followingService } from '../services/followingService';
import { openOriginalUrl, pushToast, refreshTick } from '../app/state';
import { formatDuration } from '../utils/format';
import { toneFor } from '../utils/tone';
import { intlLocale, t } from '../i18n';
import InsightCard from '../components/InsightCard.vue';
import ProgressBar from '../components/ProgressBar.vue';
import ShareUrlButton from '../components/ShareUrlButton.vue';
import TopicDetailModal from '../components/TopicDetailModal.vue';

const router = useRouter();
const data = ref<DashboardInsightData | null>(null);
const loading = ref(true);
const rebuilding = ref(false);
const dismissedCount = ref(0);
const showFullDigest = ref(false);

const importModalOpen = ref(false);
const importing = ref(false);
const importResultText = ref('');
const importDays = ref<number | null>(90);
const importProgress = ref<ImportProgress | null>(null);
let importController: AbortController | null = null;
const selectedBundle = ref<TopicBundle | null>(null);

const importRangeOptions = [7, 30, 90, 365, null] as const;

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

const dwellSummary = computed(() => {
  const activity = data.value?.activity;
  if (!activity) return { value: '', hint: '' };

  if (activity.todayDwellMs > 0) {
    const approximate = activity.todayDwellSource === 'legacy' || activity.todayDwellSource === 'mixed';
    let hint = t('dash.dwellExactHint');
    if (activity.todayDwellSource === 'legacy') hint = t('dash.dwellLegacyHint');
    if (activity.todayDwellSource === 'mixed') {
      hint = t('dash.dwellMixedHint', {
        exact: formatDuration(activity.todayDwellExactMs),
        legacy: formatDuration(activity.todayDwellLegacyMs),
      });
    }
    return {
      value: `${approximate ? '~' : ''}${formatDuration(activity.todayDwellMs)}`,
      hint,
    };
  }

  if (activity.todayDwellSource === 'daily') {
    return { value: t('dash.lessThanMin'), hint: t('dash.dwellExactHint') };
  }

  return { value: t('dash.noDwellData'), hint: t('dash.dwellEmptyHint') };
});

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

function trendText(key: string): { text: string; tone: string } {
  const shift = shiftByKey.value.get(key);
  if (!shift) return { text: t('dash.trendKeep'), tone: 'tone-neutral' };
  if (shift.direction === 'new') return { text: t('dash.trendNew'), tone: 'tone-blue' };
  if (shift.direction === 'rising') return { text: t('dash.trendRising'), tone: 'tone-green' };
  if (shift.direction === 'cooling') return { text: t('dash.trendCooling'), tone: 'tone-neutral' };
  return { text: t('dash.trendKeep'), tone: 'tone-neutral' };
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
    const [result, dismissed] = await Promise.all([
      insightService.getDashboardData(forceRebuild),
      insightService.getDismissedCount(),
    ]);
    if (current !== requestId) return;
    data.value = result;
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
    const followingOverview = await followingService.getOverview(1);
    if (current !== requestId) return;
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
  importProgress.value = { phase: 'search', percent: 2, processed: 0, total: 0 };
  importController = new AbortController();
  try {
    const result = await importBrowserHistory(importDays.value, {
      signal: importController.signal,
      onProgress: (progress) => { importProgress.value = progress; },
    });
    importResultText.value = t('dash.importResultSummary', { fetched: result.fetched, valid: result.valid, added: result.added, updated: result.updated, skipped: result.skippedExcluded });
    pushToast('success', t('dash.importToast', { fetched: result.fetched }), 6000);
    await load(true);
  } catch (err) {
    if (isOperationCancelled(err)) {
      importResultText.value = t('dash.importCancelled');
    } else {
      importResultText.value = err instanceof Error ? err.message : String(err);
      pushToast('error', t('dash.importFailed', { msg: importResultText.value }), 6000);
    }
  } finally {
    importing.value = false;
    importProgress.value = null;
    importController = null;
  }
}

function cancelImport() {
  importController?.abort();
}

watch(refreshTick, () => void load(false));
onMounted(() => void load(false));
onUnmounted(() => {
  requestId += 1;
});
</script>

<template>
  <div class="dashboard-shell">
    <header class="dashboard-head">
      <div>
        <h1 class="page-title">{{ t('dash.title') }}</h1>
        <p class="dashboard-subtitle">{{ t('dash.subtitle', { greeting, date: dateLabel }) }}</p>
      </div>
      <div class="dashboard-head-actions">
        <button class="btn-secondary" :disabled="rebuilding" @click="load(true)">
          <RefreshCw class="h-3.5 w-3.5" :stroke-width="1.75" :class="{ 'animate-spin': rebuilding }" />
          {{ rebuilding ? t('dash.analyzing') : t('dash.reanalyze') }}
        </button>
        <button class="btn-primary" @click="importModalOpen = true; importResultText = ''">
          <Upload class="h-3.5 w-3.5" :stroke-width="1.75" />{{ t('dash.importHistory') }}
        </button>
      </div>
    </header>

    <div v-if="loading && !data" class="py-16 text-center text-[14px] text-[#5B6573]">{{ t('dash.loadingFootprints') }}</div>

    <template v-if="data">
      <section class="hero-memory" :aria-label="t('dash.overviewAria')" data-activity-brief>
        <div class="hero-grid">
          <div class="hero-copy">
            <div class="hero-kicker-row">
              <span class="hero-kicker">{{ t('dash.todayMemory') }}</span>
              <span v-if="data.stale" class="tag-muted">{{ t('dash.staleResult') }}</span>
            </div>
            <p class="hero-text">{{ data.activity.headline }}</p>
            <div class="hero-actions">
              <RouterLink to="/discover" class="btn-primary btn-sm" data-link="open-discover">
                {{ t('dash.continueResearch') }}
                <ArrowUpRight class="h-3.5 w-3.5" :stroke-width="1.8" />
              </RouterLink>
              <button class="btn-secondary btn-sm" :aria-expanded="showFullDigest" data-action="toggle-digest-detail" @click="showFullDigest = !showFullDigest">
                {{ showFullDigest ? t('dash.hideDigest') : t('dash.showDigest') }}
              </button>
            </div>
            <p v-if="showFullDigest" class="hero-digest whitespace-pre-line">{{ data.digest.summary }}</p>
            <p class="hero-summary">
              {{ t('dash.summaryLine', { topics: data.metrics.topicCount, pages: data.metrics.nonSearchCanonicalCount ?? data.metrics.canonicalPageCount }) }}
            </p>
          </div>

          <dl class="metric-stack">
            <div class="metric">
              <dt>{{ t('dash.todayBrowsing') }}</dt>
              <dd>
                <b>{{ data.activity.todayPageCount }}</b>
                <small>{{ t('dash.pagesUnit') }}</small>
              </dd>
            </div>
            <div class="metric" :title="dwellSummary.hint">
              <dt>{{ t('dash.todayDwell') }}</dt>
              <dd><b>{{ dwellSummary.value }}</b></dd>
            </div>
            <div class="metric">
              <dt>{{ t('dash.activeTopics7d') }}</dt>
              <dd>
                <b>{{ data.activity.activeTopicCount }}</b>
                <small>{{ t('dash.topicUnit') }}</small>
              </dd>
            </div>
          </dl>
        </div>
      </section>

      <div class="dash-columns">
        <div class="dash-main">
      <section class="dashboard-panel dashboard-topics" :aria-label="t('dash.topicsAria')">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">{{ t('dash.recentTopics') }}</h2>
            <p class="panel-sub">{{ t('dash.topicSub') }}</p>
          </div>
          <RouterLink :to="{ path: '/history', query: { mode: 'topic' } }" class="btn-secondary btn-sm">{{ t('dash.allTopics') }}</RouterLink>
        </div>

        <div v-if="data.topics.length" class="topic-list">
          <div
            v-for="bundle in data.topics.slice(0, 4)"
            :key="bundle.topic.key"
            class="topic-row"
            data-topic-card
            data-interest-shift
          >
            <div class="topic-copy">
              <div class="topic-title-line">
                <h3 class="topic-title">{{ bundle.topic.title }}</h3>
                <span class="trend-pill" :class="trendText(bundle.topic.key).tone">{{ trendText(bundle.topic.key).text }}</span>
              </div>
              <p class="topic-meta">
                {{ t('dash.topicPages', { n: bundle.pages.length }) }} · {{ bundle.topic.keywords.slice(0, 4).join(' / ') }}
              </p>
            </div>
            <button class="btn-secondary btn-sm" :aria-label="t('topicCard.detail')" @click="openTopic(bundle)">{{ t('dash.topicDetail') }}</button>
          </div>
        </div>
        <div v-else class="empty-panel">
          <p>{{ t('dash.noTopics') }}</p>
          <button class="btn-secondary btn-sm" @click="importModalOpen = true">{{ t('dash.importBrowserHistory') }}</button>
        </div>

        <p v-if="dismissedCount > 0" class="dismissed-line">
          {{ t('dash.reducedCount', { n: dismissedCount }) }} ·
          <button class="text-link" @click="restoreDismissed">{{ t('dash.restoreAll') }}</button>
        </p>
      </section>
        </div>

        <aside class="dash-side">
      <section v-if="leadCards.length" class="dashboard-panel dashboard-leads" :aria-label="t('dash.leadsTitleLong')">
        <div class="panel-head">
          <div>
            <h2 class="panel-title">{{ t('dash.leadsTitle') }}</h2>
            <p class="panel-sub">{{ t('dash.leadsSub') }}</p>
          </div>
        </div>
        <div class="dashboard-insights">
          <InsightCard v-for="card in leadCards" :key="card.type" :card="card" @action="onCardAction" @changed="load(false)" />
        </div>
      </section>

      <section v-if="reviewPages.length" class="dashboard-panel dashboard-review" :aria-label="t('dash.reviewTitleLong')">
        <div class="panel-head">
          <h2 class="panel-title">{{ t('dash.reviewTitle') }}</h2>
          <RouterLink to="/history" class="text-link" data-link="open-history">{{ t('dash.allRecords') }}</RouterLink>
        </div>
        <ul class="recent-list">
          <li v-for="page in reviewPages" :key="page.url" class="recent-row">
            <span class="recent-favicon" :data-tone="toneFor(page.domain)" aria-hidden="true">{{ page.domain.charAt(0).toUpperCase() }}</span>
            <button class="recent-main" :title="page.url" @click="openOriginalUrl(page.url)">
              <span class="recent-title">{{ page.title }}</span>
              <span class="recent-meta">{{ page.domain }}</span>
            </button>
            <span class="recent-time">{{ formatLastVisit(page.lastVisitTime) }}</span>
            <ShareUrlButton
              :url="page.url"
              :title="page.title"
              :domain="page.domain"
              variant="sm"
              class="recent-share"
            />
          </li>
        </ul>
      </section>
        </aside>
      </div>

      <footer class="discovery-banner" data-discovery-entry>
        <div>
          <h3>{{ t('dash.footerTitle') }}</h3>
          <p>{{ t('dash.footerStats', { follow: followingCount }) }}</p>
        </div>
        <div class="banner-actions">
          <RouterLink :to="{ path: '/discover', query: { tab: 'following' } }" class="btn-secondary btn-sm" data-link="open-following">{{ t('dash.followingUpdates') }}</RouterLink>
          <RouterLink to="/discover" class="btn-primary btn-sm" data-link="open-discover">
            {{ t('dash.goDiscover') }} <ArrowUpRight class="h-3.5 w-3.5" :stroke-width="1.75" />
          </RouterLink>
        </div>
      </footer>
    </template>

    <TopicDetailModal v-if="selectedBundle" :bundle="selectedBundle" @close="selectedBundle = null" @changed="load(true)" />

    <div v-if="importModalOpen" class="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" role="dialog" aria-modal="true" :aria-label="t('dash.importBrowserHistory')">
      <div class="w-full max-w-md rounded-[10px] border border-[#E6EAF1] bg-white p-6" style="box-shadow: 0 12px 32px rgba(37,37,37,0.08)">
        <h3 class="section-title">{{ t('dash.importModalTitle') }}</h3>
        <p class="mt-2 text-[13px] leading-[1.8] text-[#5B6573]">
          {{ t('dash.importModalDesc') }}
        </p>
        <div class="mt-4">
          <span class="label-text">{{ t('dash.importRangeLabel') }}</span>
          <div class="mt-2 flex flex-wrap gap-2">
            <button
              v-for="option in importRangeOptions"
              :key="String(option)"
              class="rounded-full border px-3 py-1 text-[12px] transition-colors"
              :class="importDays === option ? 'border-[#3568D4] bg-[#F2F4F7] text-[#3568D4]' : 'border-[#E6EAF1] text-[#5B6573] hover:border-[#C9D5E5]'"
              :disabled="importing"
              @click="importDays = option"
            >{{ option === null ? t('dash.importRangeAll') : t('dash.importRangeDays', { n: option }) }}</button>
          </div>
        </div>
        <ProgressBar
          v-if="importProgress"
          class="mt-4"
          :percent="importProgress.percent"
          :message="importProgress.phase === 'search' ? t('dash.importPhaseSearch') : t('dash.importPhaseWrite', { done: importProgress.processed, total: importProgress.total })"
        />
        <p v-if="importResultText" class="mt-3 rounded-md bg-[#F7F8FA] px-3 py-2 text-[12px] leading-[1.8] text-[#59616D]" role="status">{{ importResultText }}</p>
        <div class="mt-6 flex justify-end gap-2">
          <button v-if="importing" class="btn-secondary" @click="cancelImport">{{ t('dash.cancelImport') }}</button>
          <button v-else class="btn-secondary" @click="importModalOpen = false">{{ t('common.close') }}</button>
          <button class="btn-primary" :disabled="importing" @click="runImportBrowserHistory">{{ importing ? t('dash.importing') : t('dash.startImport') }}</button>
        </div>
      </div>
    </div>
  </div>
</template>
