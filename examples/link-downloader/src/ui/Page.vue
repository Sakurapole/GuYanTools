<script lang="ts" setup>
import { ref } from 'vue';
import type { PluginRuntimeApi } from '@guyantools/plugin-sdk';
import Glyph from './Glyph.vue';
import {
  percent,
  size,
  status,
  useDownloads,
  type ChoiceEvent,
  type ValueEvent,
  type View,
} from './downloads';

const props = defineProps<{ api: PluginRuntimeApi; allowed: boolean }>();
const {
  state,
  view,
  text,
  offset,
  busy,
  notice,
  failure,
  tabs,
  pages,
  navigate,
  report,
  refresh,
  submit,
  open,
  restore,
  directory,
  result,
  task,
} = useDownloads(props.api, props.allowed);
const cancelId = ref('');
const shortcuts = [
  ['text', 'file', '文本文件'],
  ['qr', 'qr', '二维码'],
  ['torrent', 'torrent', 'BT 种子'],
  ['sniff', 'web', '网页嗅探'],
  ['telegram', 'send', 'Telegram'],
] as const;

function switchTab(event: ValueEvent) {
  cancelId.value = '';
  navigate(event.detail.value as View);
}
</script>

<template>
  <main class="ld-page" data-ui-components="guyantools">
    <gt-scrollbar class="ld-scroll" :y="true" :size="6" :show-on-hover="true" :smooth-wheel="true">
      <div class="ld-content">
        <header class="ld-line ld-header">
          <div class="ld-line">
            <span class="ld-mark"><Glyph name="link" /></span>
            <h1>链接解析下载器</h1>
          </div>
          <div class="ld-line ld-controls">
            <gt-button
              size="sm"
              variant="ghost"
              :disabled="busy || !allowed"
              @gt-click="open('history')"
              >历史记录</gt-button
            >
            <gt-button
              size="sm"
              variant="ghost"
              :disabled="busy || !allowed"
              @gt-click="open('settings')"
            >
              <Glyph name="settings" /> 设置
            </gt-button>
            <gt-button size="sm" :disabled="busy || !allowed" @gt-click="open('main')">
              <Glyph name="window" /> 完整窗口
            </gt-button>
          </div>
        </header>

        <div v-if="!allowed" class="ld-warning" role="alert">
          请在「插件管理 → 链接解析下载器 →
          管理权限」中批准原生执行、写入文件和允许所有网络连接。引擎会直接访问网站并保存下载文件。
        </div>
        <section class="ld-compose" aria-label="新建解析">
          <gt-textarea
            :value="text"
            :rows="4"
            :maxlength="4001"
            :spellcheck="false"
            resize="none"
            aria-label="分享文本"
            placeholder="粘贴分享文本、视频、网盘链接或磁力链接，可一次解析多条"
            :disabled="busy || !allowed"
            @gt-input="(event: ValueEvent) => (text = event.detail.value)"
          />
          <div class="ld-line ld-between ld-compose-actions">
            <div class="ld-line ld-tools">
              <gt-button
                v-for="tool in shortcuts"
                :key="tool[0]"
                size="sm"
                variant="ghost"
                :disabled="busy || !allowed"
                @gt-click="open(tool[0])"
                ><Glyph :name="tool[1]" /> {{ tool[2] }}</gt-button
              >
            </div>
            <div class="ld-line ld-controls">
              <gt-button
                v-if="text"
                size="sm"
                variant="ghost"
                :disabled="busy"
                @gt-click="text = ''"
                >清空</gt-button
              >
              <gt-button
                variant="primary"
                :disabled="busy || !text.trim() || text.length > 4000 || !allowed"
                @gt-click="submit"
              >
                {{ busy ? '处理中…' : '解析链接' }}
              </gt-button>
            </div>
          </div>
        </section>
        <div v-if="text.length > 4000" class="ld-warning">
          内容超过 4,000 字，可能已截断。请分批粘贴或用「文本文件」导入完整列表。
        </div>
        <div
          v-if="notice"
          class="ld-line ld-between ld-feedback"
          :class="{ 'ld-warning': failure }"
          role="status"
        >
          <span>{{ notice }}</span>
          <gt-button size="sm" variant="ghost" @gt-click="report()">关闭</gt-button>
        </div>
        <div
          v-if="state && (state.pan === 'failed' || !state.ffmpeg)"
          class="ld-warning"
          role="alert"
        >
          {{
            !state.ffmpeg
              ? 'FFmpeg 不可用，请重新安装插件。'
              : '网盘引擎启动失败，请在完整窗口查看原因。'
          }}
        </div>

        <div class="ld-line ld-between ld-toolbar">
          <gt-tabs
            :items="tabs"
            :value="view"
            size="sm"
            variant="line"
            aria-label="下载列表"
            @gt-change="switchTab"
          />
          <div class="ld-line ld-controls">
            <template v-if="view === 'results' && state?.results">
              <gt-button
                v-if="state.held"
                variant="ghost"
                size="sm"
                :disabled="busy"
                @gt-click="result('resume')"
                >继续解析</gt-button
              >
              <gt-button
                v-else-if="state.pending"
                variant="ghost"
                size="sm"
                :disabled="busy"
                @gt-click="result('pause')"
                >暂停解析</gt-button
              >
              <gt-button size="sm" variant="ghost" :disabled="busy" @gt-click="open('quality')"
                >批量画质</gt-button
              >
              <gt-button size="sm" :disabled="busy" @gt-click="result('all')">全部下载</gt-button>
            </template>
            <template v-if="view === 'tasks' && state?.tasks">
              <gt-button size="sm" variant="ghost" :disabled="busy" @gt-click="task('pauseAll')"
                >全部暂停</gt-button
              >
              <gt-button size="sm" variant="ghost" :disabled="busy" @gt-click="task('resumeAll')"
                >全部继续</gt-button
              >
              <gt-button size="sm" :disabled="busy" @gt-click="open('tasks')">管理任务</gt-button>
            </template>
            <gt-icon-button
              label="刷新"
              aria-label="刷新"
              size="sm"
              :disabled="busy || !allowed"
              @gt-click="refresh"
            >
              <Glyph name="refresh" />
            </gt-icon-button>
          </div>
        </div>

        <div v-if="!state?.items.length" class="ld-empty">
          <Glyph :name="view === 'results' ? 'link' : 'download'" />
          <strong>{{
            busy ? '正在准备下载引擎…' : view === 'results' ? '等待解析链接' : '暂无下载任务'
          }}</strong>
          <p v-if="view === 'results'">
            粘贴链接后选择画质或格式。需要登录、选集或勾选文件时，打开完整窗口。
          </p>
          <p v-else>从解析结果中开始下载，任务进度会显示在这里。</p>
          <gt-button v-if="allowed && !state" :disabled="busy" size="sm" @gt-click="restore"
            >载入上次任务</gt-button
          >
        </div>
        <article v-for="item in state?.items" :key="item.id" class="ld-row">
          <div class="ld-line ld-summary">
            <span class="ld-kind">
              <Glyph
                :name="
                  item.kind === 'pan'
                    ? 'folder'
                    : item.kind === 'tg'
                      ? 'send'
                      : item.kind === 'sniff'
                        ? 'web'
                        : 'media'
                "
              />
            </span>
            <div class="ld-info">
              <strong :title="item.title">{{ item.title }}</strong>
              <div class="ld-meta ld-line">
                <span>{{ item.source }}</span>
                <span :class="'ld-state ld-' + item.state">{{ status(item) }}</span>
                <template v-if="view === 'tasks'">
                  <span v-if="item.total || item.done"
                    >{{ size(item.done) }}{{ item.total ? ' / ' + size(item.total) : '' }}</span
                  >
                  <span v-if="item.speed && item.state === 'running'"
                    >{{ size(item.speed) }}/s</span
                  >
                </template>
              </div>
              <div
                v-if="view === 'tasks'"
                class="ld-track"
                role="progressbar"
                :aria-label="item.title"
                :aria-valuenow="percent(item)"
              >
                <div :style="{ width: percent(item) + '%' }" />
              </div>
            </div>
          </div>
          <div v-if="view === 'results'" class="ld-line ld-controls">
            <template v-if="item.options?.length">
              <gt-select
                class="ld-quality"
                :value="item.selected ?? -1"
                :options="item.options.map((o) => ({ value: o.index, label: o.title }))"
                :disabled="busy"
                size="sm"
                aria-label="画质或格式"
                @gt-change="
                  (event: ChoiceEvent) => result('select', item, Number(event.detail.value))
                "
              />
              <gt-button
                size="sm"
                variant="primary"
                :disabled="busy"
                @gt-click="result('download', item)"
              >
                {{ item.live ? '录制' : '下载' }}
              </gt-button>
            </template>
            <gt-button
              v-if="item.state === 'error' && item.kind === 'media'"
              size="sm"
              :disabled="busy"
              @gt-click="result('retry', item)"
              >重试</gt-button
            >
            <gt-button
              size="sm"
              variant="ghost"
              :disabled="busy"
              @gt-click="result('details', item)"
            >
              {{ item.state === 'list' ? '选择内容' : '详情' }}
            </gt-button>
          </div>
          <div v-else class="ld-line ld-controls">
            <gt-button
              v-if="['running', 'queued'].includes(item.state)"
              size="sm"
              :disabled="busy"
              @gt-click="task('pause', item)"
              >{{ item.live && item.state === 'running' ? '结束录制' : '暂停' }}</gt-button
            >
            <gt-button
              v-if="['paused', 'failed', 'canceled'].includes(item.state)"
              size="sm"
              :disabled="busy"
              @gt-click="task('resume', item)"
              >{{ item.state === 'paused' ? '继续' : '重试' }}</gt-button
            >
            <template
              v-if="
                item.kind === 'media' &&
                !item.live &&
                ['queued', 'running', 'paused'].includes(item.state)
              "
            >
              <gt-button
                v-if="cancelId !== item.id"
                size="sm"
                variant="ghost"
                :disabled="busy"
                @gt-click="cancelId = item.id"
                >取消</gt-button
              >
              <template v-else>
                <gt-button
                  size="sm"
                  variant="danger"
                  :disabled="busy"
                  @gt-click="
                    task('cancel', item);
                    cancelId = '';
                  "
                  >确认取消</gt-button
                >
                <gt-button size="sm" variant="ghost" @gt-click="cancelId = ''">返回</gt-button>
              </template>
            </template>
            <gt-button
              v-if="['done', 'exists'].includes(item.state) && item.kind === 'media'"
              size="sm"
              :disabled="busy"
              @gt-click="task('reveal', item)"
              >显示文件</gt-button
            >
            <gt-button
              v-if="item.kind === 'pan'"
              variant="ghost"
              size="sm"
              :disabled="busy"
              @gt-click="open('tasks')"
              >详情</gt-button
            >
          </div>
        </article>
        <div v-if="pages > 1" class="ld-line ld-pagination">
          <gt-button
            size="sm"
            :disabled="busy || offset === 0"
            @gt-click="navigate(view, offset - 8)"
            >上一页</gt-button
          >
          <span>{{ offset / 8 + 1 }} / {{ pages }}</span>
          <gt-button
            size="sm"
            :disabled="busy || offset / 8 + 1 >= pages"
            @gt-click="navigate(view, offset + 8)"
            >下一页</gt-button
          >
        </div>
        <footer class="ld-line ld-between ld-footer">
          <div class="ld-line">
            <gt-button size="sm" variant="ghost" :disabled="busy || !allowed" @gt-click="directory">
              <Glyph name="folder" />
              {{ state?.directory ? '保存到 ' + state.directory : '选择保存目录' }}
            </gt-button>
            <gt-button
              v-if="state"
              size="sm"
              variant="ghost"
              :disabled="busy"
              @gt-click="open('folder')"
              >打开目录</gt-button
            >
          </div>
          <div class="ld-line">
            <small v-if="state">引擎 {{ state.version }}</small>
            <gt-button
              size="sm"
              variant="ghost"
              :disabled="busy || !allowed"
              @gt-click="open('accounts')"
              >网盘账号</gt-button
            >
            <gt-button
              size="sm"
              variant="ghost"
              :disabled="busy || !allowed"
              @gt-click="open('favorites')"
              >收藏夹</gt-button
            >
          </div>
        </footer>
      </div>
    </gt-scrollbar>
  </main>
</template>
