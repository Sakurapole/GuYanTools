function cardSlotPresence(props) {
  return { header: Boolean(props.heading), body: true, footer: Boolean(props.footer) };
}

function panelHeaderActionPresence(props) {
  return Boolean(props.actionLabel);
}

function toolbarSlotFor(item, index) {
  const slot = item.slot || (index === 0 ? 'leading' : 'trailing');
  if (!['leading', 'main', 'trailing'].includes(slot))
    throw Error('Unsupported toolbar slot: ' + slot);
  return slot;
}

function toolbarSlotGroups(items) {
  return Object.fromEntries(
    ['leading', 'main', 'trailing'].map((slot) => [
      slot,
      items
        .map((item, index) => ({ item, index }))
        .filter(({ item, index }) => toolbarSlotFor(item, index) === slot)
        .map(({ item }) => item),
    ])
  );
}

module.exports = { cardSlotPresence, panelHeaderActionPresence, toolbarSlotFor, toolbarSlotGroups };
