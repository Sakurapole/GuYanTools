import type {
  MusicComment,
  MusicCommentMutation,
  MusicCommentPage,
  MusicCommentQuery,
} from '@/contracts/music';

function token(value: unknown): value is string {
  return (
    typeof value === 'string' && !!value.trim() && value.length <= 256 && !/[\r\n]/.test(value)
  );
}

export function commentQuery(input: MusicCommentQuery): MusicCommentQuery {
  if (
    !input ||
    !['hot', 'latest'].includes(input.sort) ||
    !Number.isInteger(input.limit) ||
    input.limit < 1 ||
    input.limit > 50 ||
    !Number.isSafeInteger(input.offset) ||
    input.offset < 0 ||
    (input.cursor !== undefined && !token(input.cursor)) ||
    (input.parentId !== undefined && !token(input.parentId))
  )
    throw new Error('MUSIC_COMMENT_QUERY_INVALID');
  const { sort, limit, offset, cursor, parentId } = input;
  return { sort, limit, offset, ...(cursor && { cursor }), ...(parentId && { parentId }) };
}

export function commentMutation(input: MusicCommentMutation): MusicCommentMutation {
  if (input?.action === 'setLike' && token(input.commentId) && typeof input.liked === 'boolean')
    return { action: 'setLike', commentId: input.commentId, liked: input.liked };
  if (
    input?.action === 'publish' &&
    typeof input.content === 'string' &&
    input.content.trim() &&
    input.content.length <= 500 &&
    (input.replyToId === undefined || token(input.replyToId))
  )
    return {
      action: 'publish',
      content: input.content.trim(),
      ...(input.replyToId && { replyToId: input.replyToId }),
    };
  throw new Error('MUSIC_COMMENT_MUTATION_INVALID');
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function avatar(value: unknown) {
  if (typeof value !== 'string' || value.length > 2048) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch {
    // A broken avatar should not hide the comment.
  }
}

function comment(item: MusicComment): MusicComment {
  if (
    !token(item?.id) ||
    typeof item.author !== 'string' ||
    typeof item.content !== 'string' ||
    item.content.length > 10000 ||
    !item.content.trim()
  )
    throw new Error('invalid-response');
  const { id, author, content, createdAt, likeCount, liked, replyCount, replyTo } = item;
  const avatarUrl = avatar(item.avatarUrl);
  return {
    id,
    author: author.slice(0, 128),
    content,
    ...(avatarUrl && { avatarUrl }),
    ...(count(createdAt) && createdAt <= 8640000000000000 && { createdAt }),
    ...(count(likeCount) && { likeCount }),
    ...(typeof liked === 'boolean' && { liked }),
    ...(count(replyCount) && { replyCount }),
    ...(typeof replyTo?.author === 'string' &&
      typeof replyTo.content === 'string' && {
        replyTo: { author: replyTo.author.slice(0, 128), content: replyTo.content.slice(0, 1000) },
      }),
  };
}

export function commentPage(page: MusicCommentPage, query: MusicCommentQuery): MusicCommentPage {
  if (
    !Array.isArray(page?.items) ||
    page.items.length > query.limit ||
    (page.nextCursor !== undefined && !token(page.nextCursor))
  )
    throw new Error('invalid-response');
  const items = page.items.map(comment);
  const nextOffset = page.nextOffset ?? query.offset + items.length;
  const hasMore =
    page.hasMore === true && items.length > 0 && count(nextOffset) && nextOffset > query.offset;
  return {
    items,
    hasMore,
    ...(count(page.total) && { total: page.total }),
    ...(hasMore && { nextOffset }),
    ...(hasMore && page.nextCursor && { nextCursor: page.nextCursor }),
  };
}
