#!/usr/bin/env node
const { loadRegistry, saveRegistry, checkConflict, REGISTRY_PATH } = require('../utils/channel-registry');

function parseArgs(argv) {
  const cmd = argv[2] || 'list';
  const flags = {};
  for (let i = 3; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const key = argv[i].slice(2);
      const val = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      flags[key] = val;
    }
  }
  return { cmd, flags };
}

function splitList(val) {
  return String(val || '').split(',').map(s => s.trim()).filter(Boolean);
}

function main() {
  const { cmd, flags } = parseArgs(process.argv);
  const reg = loadRegistry();

  if (cmd === 'list') {
    console.log(`Channel Registry: ${REGISTRY_PATH} (${reg.channels.length} channels)`);
    for (const ch of reg.channels) {
      console.log(`- ${ch.name} (${ch.handle || 'no-handle'}) | ${ch.niche} | machine=${ch.machine || '?'} | slot=${ch.scheduleSlotVN || '?'} | topics=${(ch.topics || []).length}`);
    }
    return;
  }

  if (cmd === 'check') {
    const res = checkConflict({
      name: flags.name,
      handle: flags.handle,
      niche: flags.niche,
      subNiche: flags.subniche,
      topic: flags.topic,
      keywords: splitList(flags.keywords),
      excludeChannelName: flags.exclude
    });
    if (res.hasConflict) {
      console.log('CONFLICT DETECTED:');
      for (const c of res.conflicts) {
        console.log(`  [${c.type}] vs "${c.channel}": ${c.detail}`);
      }
      process.exit(1);
    }
    console.log('OK: No channel name, niche, keyword, or topic conflicts.');
    return;
  }

  if (cmd === 'add-channel') {
    if (!flags.name || !flags.niche) {
      console.error('Usage: node scripts/channel-registry.js add-channel --name "..." --niche "..." [--handle "@..."] [--subniche "..."] [--keywords "a,b"] [--machine "..."] [--slot "22:00"]');
      process.exit(2);
    }
    const keywords = splitList(flags.keywords);
    const res = checkConflict({ name: flags.name, handle: flags.handle, niche: flags.niche, subNiche: flags.subniche, keywords });
    if (res.hasConflict && flags.force !== 'true') {
      console.error('Refused to add channel — conflicts found (pass --force true only if intentional):');
      for (const c of res.conflicts) console.error(`  [${c.type}] vs "${c.channel}": ${c.detail}`);
      process.exit(1);
    }
    reg.channels.push({
      name: flags.name,
      handle: flags.handle || '',
      workspace: flags.workspace || '',
      machine: flags.machine || 'unassigned',
      status: flags.status || 'active',
      region: flags.region || 'US/UK/AU/CA',
      format: flags.format || 'hybrid-shorts-first',
      voice: flags.voice || '',
      bgm: flags.bgm || '',
      scheduleSlotVN: flags.slot || '',
      niche: flags.niche,
      subNiche: flags.subniche || '',
      keywords,
      topics: []
    });
    saveRegistry(reg);
    console.log(`Added channel "${flags.name}" to ${REGISTRY_PATH}`);
    return;
  }

  if (cmd === 'add-topic') {
    if (!flags.channel || !flags.topic) {
      console.error('Usage: node scripts/channel-registry.js add-topic --channel "..." --topic "..."');
      process.exit(2);
    }
    const target = reg.channels.find(c => c.name.toLowerCase() === flags.channel.toLowerCase());
    if (!target) {
      console.error(`Channel "${flags.channel}" not found in registry.`);
      process.exit(2);
    }
    const res = checkConflict({ topic: flags.topic });
    if (res.hasConflict && flags.force !== 'true') {
      console.error('Refused to add topic — duplicate/overlap detected:');
      for (const c of res.conflicts) console.error(`  [${c.type}] vs "${c.channel}": ${c.detail}`);
      process.exit(1);
    }
    target.topics = target.topics || [];
    target.topics.push(flags.topic);
    saveRegistry(reg);
    console.log(`Recorded topic "${flags.topic}" under "${target.name}".`);
    return;
  }

  console.error(`Unknown command: ${cmd}. Use: list | check | add-channel | add-topic`);
  process.exit(2);
}

main();
