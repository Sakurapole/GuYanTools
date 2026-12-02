import { Component, h, Host, Prop } from '@stencil/core';
@Component({ tag: 'gt-file-icon', shadow: true, styleUrl: 'gt-file-icon.css' })
export class GtFileIcon {
  @Prop() name = '';
  @Prop({ attribute: 'is-dir', reflect: true }) isDir = false;
  private iconType(): string {
    if (this.isDir) return 'dir';

    const ext = this.name.includes('.')
      ? this.name.slice(this.name.lastIndexOf('.') + 1).toLowerCase()
      : '';
    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico'].includes(ext)) return 'image';
    if (['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v'].includes(ext)) return 'video';
    if (['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a'].includes(ext)) return 'audio';
    if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz'].includes(ext)) return 'archive';
    if (
      [
        'js',
        'ts',
        'jsx',
        'tsx',
        'rs',
        'py',
        'java',
        'c',
        'cpp',
        'h',
        'hpp',
        'go',
        'php',
        'cs',
        'vue',
        'html',
        'css',
        'scss',
      ].includes(ext)
    )
      return 'code';
    if (['pdf', 'doc', 'docx', 'txt', 'md', 'xls', 'xlsx', 'ppt', 'pptx'].includes(ext))
      return 'document';
    if (['json', 'yaml', 'yml', 'toml', 'ini', 'env', 'conf', 'config', 'lock'].includes(ext))
      return 'config';
    if (['sh', 'bat', 'cmd', 'ps1'].includes(ext)) return 'shell';
    return 'generic';
  }
  render() {
    const type = this.iconType();
    return (
      <Host>
        <span
          part="base"
          class={`ui-file-icon ui-file-icon--${type}`}
          data-type={type}
          title={this.isDir ? '文件夹' : this.name}
        >
          {type === 'dir' ? (
            <svg part="icon" viewBox="0 0 20 20" aria-hidden="true">
              {' '}
              <path d="M2.5 6.5h5l1.4 1.6h8.6v6.9a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 15z" />{' '}
              <path d="M2.5 6V5a1.5 1.5 0 0 1 1.5-1.5h3.6L9 5h7a1.5 1.5 0 0 1 1.5 1.5V8" />{' '}
            </svg>
          ) : type === 'image' ? (
            <svg part="icon" viewBox="0 0 20 20" aria-hidden="true">
              {' '}
              <rect x="3" y="3.5" width="14" height="13" rx="2" /> <circle cx="8" cy="8" r="1.5" />{' '}
              <path d="M5.5 14l3.2-3.2 2.3 2.3 1.8-1.8 1.7 2.7" />{' '}
            </svg>
          ) : type === 'video' ? (
            <svg part="icon" viewBox="0 0 20 20" aria-hidden="true">
              {' '}
              <rect x="3" y="3.5" width="10.5" height="13" rx="2" />{' '}
              <path d="M10.5 8.2l3.8-2.2v8l-3.8-2.2" /> <path d="M8 8l3.5 2-3.5 2z" />{' '}
            </svg>
          ) : type === 'audio' ? (
            <svg part="icon" viewBox="0 0 20 20" aria-hidden="true">
              {' '}
              <path d="M7.2 7.5H10l3.5-2v9l-3.5-2H7.2z" />{' '}
              <path d="M14.5 8.2a3.2 3.2 0 0 1 0 3.6" />{' '}
              <path d="M16.2 6.6a5.4 5.4 0 0 1 0 6.8" />{' '}
            </svg>
          ) : type === 'archive' ? (
            <svg part="icon" viewBox="0 0 20 20" aria-hidden="true">
              {' '}
              <rect x="4" y="3.5" width="12" height="13" rx="2" /> <path d="M7 6h6" />{' '}
              <path d="M8 8.5h4" /> <path d="M8.8 11h2.4v3H8.8z" />{' '}
            </svg>
          ) : type === 'code' ? (
            <svg part="icon" viewBox="0 0 20 20" aria-hidden="true">
              {' '}
              <path d="M7.2 6.2L4.2 10l3 3.8" /> <path d="M12.8 6.2l3 3.8-3 3.8" />{' '}
              <path d="M11.2 5l-2.4 10" />{' '}
            </svg>
          ) : type === 'document' ? (
            <svg part="icon" viewBox="0 0 20 20" aria-hidden="true">
              {' '}
              <path d="M6 3.5h5.5L15 7v9a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 5 16V5a1.5 1.5 0 0 1 1-1.4z" />{' '}
              <path d="M11.5 3.5V7H15" /> <path d="M7.5 10h5" /> <path d="M7.5 12.5h5" />{' '}
            </svg>
          ) : type === 'config' ? (
            <svg part="icon" viewBox="0 0 20 20" aria-hidden="true">
              {' '}
              <path d="M10 3.2l1 .7 1.2-.2.8 1 .9.3.1 1.2.9.8-.4 1.1.4 1.1-.9.8-.1 1.2-.9.3-.8 1-1.2-.2-1 .7-1-.7-1.2.2-.8-1-.9-.3-.1-1.2-.9-.8.4-1.1-.4-1.1.9-.8.1-1.2.9-.3.8-1 1.2.2z" />{' '}
              <circle cx="10" cy="10" r="2.2" />{' '}
            </svg>
          ) : type === 'shell' ? (
            <svg part="icon" viewBox="0 0 20 20" aria-hidden="true">
              {' '}
              <rect x="3" y="4" width="14" height="12" rx="2" /> <path d="M6.5 8l2 2-2 2" />{' '}
              <path d="M9.8 12h3.7" />{' '}
            </svg>
          ) : (
            <svg part="icon" viewBox="0 0 20 20" aria-hidden="true">
              {' '}
              <path d="M6 3.5h5.5L15 7v9a1.5 1.5 0 0 1-1.5 1.5h-7A1.5 1.5 0 0 1 5 16V5a1.5 1.5 0 0 1 1-1.4z" />{' '}
              <path d="M11.5 3.5V7H15" />{' '}
            </svg>
          )}
        </span>
      </Host>
    );
  }
}
