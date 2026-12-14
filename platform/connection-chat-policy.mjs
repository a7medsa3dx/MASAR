const isId = value => typeof value === "string" && value.length > 0;

export function canStartConnectionConversation({
  connectionStatus,
  requesterId,
  recipientId,
  actorId,
  otherUserId,
  requesterActive,
  recipientActive,
  blocked = false,
}) {
  if (!isId(actorId) || !isId(otherUserId) || actorId === otherUserId) return false;
  if (connectionStatus !== "accepted" || blocked) return false;
  if (requesterActive !== true || recipientActive !== true) return false;
  const pair = new Set([requesterId, recipientId]);
  return pair.size === 2 && pair.has(actorId) && pair.has(otherUserId);
}

export function canAccessConnectionConversation({
  connectionStatus,
  actorId,
  requesterId,
  recipientId,
  actorActive,
  otherUserActive,
  blocked = false,
}) {
  if (!isId(actorId) || actorActive !== true || otherUserActive !== true) return false;
  if (connectionStatus !== "accepted" || blocked) return false;
  return actorId === requesterId || actorId === recipientId;
}

export function canSendConnectionMessage(input) {
  return canAccessConnectionConversation(input);
}
