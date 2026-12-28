"use strict";

// Relationship keys, participant IDs and the stored payload must agree
// before returning a chat ID to any caller, including unread summaries.
const validId = value => typeof value === "string" && value.length > 0 && value.trim() === value;
const pair = ids => Array.isArray(ids) && ids.length === 2 && validId(ids[0]) && validId(ids[1]) && ids[0] !== ids[1];
const connection = (row, key = row?.id) => validId(key) && row?.id === key && !row.deletedAt && pair(row.userIds);
const request = (row, key = row?.id) => validId(key) && row?.id === key && !row.deletedAt && pair([row.fromUserId, row.toUserId]);
const keyMatch = prefix => ({ pk, sk, data }) => sk === "META" && pk === prefix + data?.id;
const localRows = rows => Object.entries(rows || {}).filter(([id, row]) => id === row?.id).map(([, row]) => row);

module.exports = { pair, connection, request, keyMatch, localRows };
