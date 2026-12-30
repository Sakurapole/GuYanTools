import type { RemoteComponentContract, RemoteShape } from './remote_component_schema.js';

/** Numeric tracks, sampled on the interval [0,1]. No URLs, executable code or draw callbacks. */
export type MotionSettings = {
  duration: number;
  detail: number;
  thickness: number;
  zoom: boolean;
  title: string;
  subtitle: string;
  showTitle: boolean;
  position: string;
};
export type MotionSample = { id: string; name: string; type: 'image' | 'video' };
export type MotionTimeline = {
  tracks: number[];
  colorAt: number;
  hold: number;
  inspect: number;
};
export type MotionStatus = {
  time: number;
  start: number;
  sourceDuration: number;
  width: number;
  height: number;
  strokes: number;
  sample: string;
  name: string;
  type: string;
  anchor: string;
  busy: string;
  playing: boolean;
  dirty: boolean;
  message: string;
  settings?: MotionSettings;
};

/** Called after the shape check. Reject incomplete tracks before keeping a revision. */
export function validMotionModel(props: Record<string, unknown>) {
  const {
    settings: s,
    samples,
    timeline: t,
  } = props as {
    settings: MotionSettings;
    samples: MotionSample[];
    timeline: MotionTimeline;
  };
  return (
    samples.length > 0 &&
    samples.length <= 16 &&
    new Set(samples.map((item) => item.id)).size === samples.length &&
    samples.every(
      (item) =>
        /^[a-z0-9_-]{1,48}$/.test(item.id) && item.name.length > 0 && item.name.length <= 100
    ) &&
    s.title.length <= 28 &&
    s.subtitle.length <= 60 &&
    s.duration >= 2 &&
    s.duration <= 12 &&
    s.detail >= 0 &&
    s.detail <= 100 &&
    s.thickness >= 0.3 &&
    s.thickness <= 2.5 &&
    t.tracks.length >= 14 &&
    t.tracks.length <= 1008 &&
    t.tracks.length % 7 === 0 &&
    t.tracks.every((value, i) =>
      i % 7 === 5 ? value >= 1 && value <= 2 : value >= 0 && value <= 1
    ) &&
    [t.colorAt, t.hold, t.inspect].every((value) => value >= 0 && value <= 1)
  );
}
const number: RemoteShape = { kind: 'number' };
const bool: RemoteShape = { kind: 'boolean' };
const text: RemoteShape = { kind: 'string' };
const settings: RemoteShape = {
  kind: 'object',
  fields: {
    duration: number,
    detail: number,
    thickness: number,
    zoom: bool,
    title: text,
    subtitle: text,
    showTitle: bool,
    position: {
      kind: 'enum',
      values: [
        'auto',
        'top-left',
        'top',
        'top-right',
        'left',
        'center',
        'right',
        'bottom-left',
        'bottom',
        'bottom-right',
      ],
    },
  },
};
const empty: RemoteShape = { kind: 'void' };
export const motionCanvas: RemoteComponentContract = {
  props: {
    settings: { required: true, shape: settings },
    timeline: {
      required: true,
      shape: {
        kind: 'object',
        fields: {
          tracks: { kind: 'array', items: number },
          colorAt: number,
          hold: number,
          inspect: number,
        },
      },
    },
    samples: {
      required: true,
      shape: {
        kind: 'array',
        items: {
          kind: 'object',
          fields: {
            id: text,
            name: text,
            type: { kind: 'enum', values: ['image', 'video'] },
          },
        },
      },
    },
  },
  events: {
    'gt-change': {
      kind: 'object',
      fields: {
        time: number,
        start: number,
        sourceDuration: number,
        width: number,
        height: number,
        strokes: number,
        sample: text,
        name: text,
        type: text,
        anchor: text,
        busy: text,
        playing: bool,
        dirty: bool,
        message: text,
        settings: { ...settings, optional: true },
      },
    },
  },
  calls: {
    toggle: empty,
    replay: empty,
    seek: number,
    compare: empty,
    preview: empty,
    fullscreen: empty,
    select: text,
    importFile: empty,
    selectFrame: empty,
    save: empty,
    cancel: empty,
    exportFile: { kind: 'enum', values: ['image', 'video', 'html'] },
  },
  slots: [],
};
