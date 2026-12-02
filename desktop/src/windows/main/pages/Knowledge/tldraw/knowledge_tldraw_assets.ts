import iconsUrl from '@tldraw/assets/icons/icon/0_merged.svg?url';
import monoBoldUrl from '@tldraw/assets/fonts/IBMPlexMono-Bold.woff2?url';
import monoBoldItalicUrl from '@tldraw/assets/fonts/IBMPlexMono-BoldItalic.woff2?url';
import monoUrl from '@tldraw/assets/fonts/IBMPlexMono-Medium.woff2?url';
import monoItalicUrl from '@tldraw/assets/fonts/IBMPlexMono-MediumItalic.woff2?url';
import sansBoldUrl from '@tldraw/assets/fonts/IBMPlexSans-Bold.woff2?url';
import sansBoldItalicUrl from '@tldraw/assets/fonts/IBMPlexSans-BoldItalic.woff2?url';
import sansUrl from '@tldraw/assets/fonts/IBMPlexSans-Medium.woff2?url';
import sansItalicUrl from '@tldraw/assets/fonts/IBMPlexSans-MediumItalic.woff2?url';
import serifBoldUrl from '@tldraw/assets/fonts/IBMPlexSerif-Bold.woff2?url';
import serifBoldItalicUrl from '@tldraw/assets/fonts/IBMPlexSerif-BoldItalic.woff2?url';
import serifUrl from '@tldraw/assets/fonts/IBMPlexSerif-Medium.woff2?url';
import serifItalicUrl from '@tldraw/assets/fonts/IBMPlexSerif-MediumItalic.woff2?url';
import drawBoldUrl from '@tldraw/assets/fonts/Shantell_Sans-Informal_Bold.woff2?url';
import drawBoldItalicUrl from '@tldraw/assets/fonts/Shantell_Sans-Informal_Bold_Italic.woff2?url';
import drawUrl from '@tldraw/assets/fonts/Shantell_Sans-Informal_Regular.woff2?url';
import drawItalicUrl from '@tldraw/assets/fonts/Shantell_Sans-Informal_Regular_Italic.woff2?url';
import zhCnUrl from '@tldraw/assets/translations/zh-cn.json?url';

const icon = (name: string) => `${iconsUrl}#${name}`;

export const knowledgeTldrawAssetUrls = {
  fonts: {
    tldraw_mono_bold: monoBoldUrl,
    tldraw_mono_italic_bold: monoBoldItalicUrl,
    tldraw_mono: monoUrl,
    tldraw_mono_italic: monoItalicUrl,
    tldraw_sans_bold: sansBoldUrl,
    tldraw_sans_italic_bold: sansBoldItalicUrl,
    tldraw_sans: sansUrl,
    tldraw_sans_italic: sansItalicUrl,
    tldraw_serif_bold: serifBoldUrl,
    tldraw_serif_italic_bold: serifBoldItalicUrl,
    tldraw_serif: serifUrl,
    tldraw_serif_italic: serifItalicUrl,
    tldraw_draw_bold: drawBoldUrl,
    tldraw_draw_italic_bold: drawBoldItalicUrl,
    tldraw_draw: drawUrl,
    tldraw_draw_italic: drawItalicUrl,
  },
  icons: new Proxy<Record<string, string>>({}, { get: (_target, name: string) => icon(name) }),
  translations: { 'zh-cn': zhCnUrl },
  embedIcons: {},
} as const;
