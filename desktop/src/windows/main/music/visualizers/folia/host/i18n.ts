export const useTranslation = () => ({
  t: (key: string): string => {
    if (key === 'ui.noTrack') return '暂无曲目';
    if (key === 'ui.waitingForMusic') return '等待音乐...';
    return key;
  },
});
