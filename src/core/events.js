// core/events.js — global event bus + frozen event-name registry (spine)

const listeners = new Map(); // evt -> Set<fn>

export const bus = {
  on(evt, fn) {
    let set = listeners.get(evt);
    if (!set) { set = new Set(); listeners.set(evt, set); }
    set.add(fn);
    return fn;
  },
  off(evt, fn) { listeners.get(evt)?.delete(fn); },
  once(evt, fn) {
    const wrap = (p) => { bus.off(evt, wrap); fn(p); };
    return bus.on(evt, wrap);
  },
  emit(evt, payload) {
    const set = listeners.get(evt);
    if (!set) return;
    for (const fn of [...set]) {
      try { fn(payload); }
      catch (err) { console.error(`[bus] listener error for "${evt}":`, err); }
    }
  },
};

export const EVT = Object.freeze({
  MODE_CHANGED: 'mode_changed',
  GAME_READY: 'game_ready',
  GAME_STARTED: 'game_started',
  GAME_LOADED: 'game_loaded',
  TICK: 'tick',
  QUALITY_CHANGED: 'quality_changed',
  TIME_OF_DAY: 'time_of_day',
  WEATHER_CHANGED: 'weather_changed',
  REGION_ENTERED: 'region_entered',
  PLAYER_MOVED: 'player_moved',
  PLAYER_DAMAGED: 'player_damaged',
  PLAYER_DIED: 'player_died',
  PLAYER_RESPAWN: 'player_respawn',
  DAMAGE_DEALT: 'damage_dealt',
  ENTITY_DIED: 'entity_died',
  MELEE_SWING: 'melee_swing',
  BLOCKED: 'blocked',
  DODGED: 'dodged',
  ABILITY_USED: 'ability_used',
  PROJECTILE_HIT: 'projectile_hit',
  XP_GAINED: 'xp_gained',
  LEVEL_UP: 'level_up',
  ATTR_CHANGED: 'attr_changed',
  ITEM_PICKED: 'item_picked',
  ITEM_USED: 'item_used',
  ITEM_EQUIPPED: 'item_equipped',
  GOLD_CHANGED: 'gold_changed',
  LOOT_DROPPED: 'loot_dropped',
  LOOT_OPENED: 'loot_opened',
  QUEST_STARTED: 'quest_started',
  QUEST_ADVANCED: 'quest_advanced',
  QUEST_COMPLETED: 'quest_completed',
  OBJECTIVE_PROGRESS: 'objective_progress',
  DIALOGUE_STARTED: 'dialogue_started',
  DIALOGUE_LINE: 'dialogue_line',
  DIALOGUE_ENDED: 'dialogue_ended',
  DIALOGUE_TALKED: 'dialogue_talked',
  SHOP_OPENED: 'shop_opened',
  POI_USED: 'poi_used',
  SHRINE_UNLOCKED: 'shrine_unlocked',
  BOSS_ENGAGED: 'boss_engaged',
  BOSS_PHASE: 'boss_phase',
  BOSS_DEFEATED: 'boss_defeated',
  NOTIFY: 'notify',
  SFX: 'sfx',
  MUSIC_MOOD: 'music_mood',
  CAMERA_SHAKE: 'camera_shake',
  HITSTOP: 'hitstop',
  INTERACT_FOCUS: 'interact_focus',
  SAVE_DONE: 'save_done',
});
