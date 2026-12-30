export type PluginLogLevel = 'debug' | 'info' | 'warn' | 'error';

export type PluginLogSource =
  'logger' | 'page' | 'widget' | 'worker' | 'native' | 'native-core' | 'process' | 'model';

export const PLUGIN_LOG_PAGE_SIZE = 200;
export const PLUGIN_LOG_ARCHIVE_DAYS = 7;
export const MAX_PLUGIN_LOG_MESSAGE = 4096;

export interface PluginRuntimeLogEntry {
  id: string;
  pluginId: string;
  timestamp: number;
  level: PluginLogLevel;
  source: PluginLogSource;
  message: string;
  meta?: string;
}

export interface PluginRuntimeLogDates {
  today: string;
  dates: string[];
}

export interface PluginRuntimeLogQuery {
  pluginId: string;
  date: string;
  level?: PluginLogLevel;
  search?: string;
  before?: string;
  live?: PluginRuntimeLogCursor;
}

export interface PluginRuntimeLogCursor {
  segment: string;
  offset: number;
}

export interface PluginRuntimeLogPage {
  entries: PluginRuntimeLogEntry[];
  hasOlder: boolean;
  live: PluginRuntimeLogCursor;
  incremental: boolean;
  today: string;
}

export function isPluginLogLevel(value: unknown): value is PluginLogLevel {
  return value === 'debug' || value === 'info' || value === 'warn' || value === 'error';
}
