/**
 * strings.js
 * ==========
 * Every piece of text the player sees, so the game can be translated.
 *
 * Use in code:   FarmSim.t('msg_harvest', { n: 2, item: 'Maize' })
 * Placeholders in {curly braces} are filled from the second argument.
 *
 * TO ADD A LANGUAGE: add a block like `fr: { ... }` below with the same keys,
 * then set FarmSim.Strings.lang = 'fr'. Missing keys fall back to English.
 *
 * NOTE ON FONTS: the slice draws text with the device's own font. Local
 * languages (Krio, Temne, Mende, Susu...) and words with letters like ɛ, ɔ or ŋ
 * will need a custom pixel font that includes those letters.
 *
 * Krio words used here (please have a native speaker review):
 *   Kushe = hello, Tenki = thank you, How di bodi? = how are you?
 */
(function (FS) {
  'use strict';

  const en = {
    // ---- HUD ----
    season_firstrain: 'First Rain',
    season_bigrain: 'Big Rain',       // also called the Hungry Season
    season_harmattan: 'Harmattan',
    season_warm: 'Warm Season',
    hud_date: 'Day {day} - {season} - Year {year}',
    hud_money: '{n}',
    money_cowrie: '{n} cowries',
    money_cowrie_one: '{n} cowrie',
    weather_rain: 'Rain',
    weather_sun: 'Sun',

    // ---- Items ----
    item_hoe: 'Hoe',
    item_can: 'Watering can',
    item_seed_maize: 'Maize seed',
    item_seed_groundnut: 'Groundnut seed',
    item_seed_krainkrain: 'Krain krain seed',
    item_seed_pepper: 'Pepper seed',
    item_seed_cassava: 'Cassava cutting',
    item_maize: 'Maize',
    item_groundnut: 'Groundnut',
    item_krainkrain: 'Krain krain',
    item_pepper: 'Pepper',
    item_cassava: 'Cassava',
    item_pot: 'Water pot',
    item_pot_fresh: 'Pot of fresh water',
    item_pot_brackish: 'Pot of brackish water',
    item_pot_salt: 'Pot of salt water',
    item_calabash: 'Calabash',
    item_calabash_fresh: 'Calabash of fresh water',
    item_calabash_brackish: 'Calabash of brackish water',
    item_calabash_salt: 'Calabash of salt water',

    // ---- Water ----
    water_fresh: 'fresh',
    water_brackish: 'brackish',
    water_salt: 'salt',
    msg_filled: 'You fill the {vessel} with {water} water.',
    msg_vessel_empty: 'Fill it at the river, a creek or the sea first.',
    msg_salty_crops: 'That water is {water}: the salt would hurt the crops. Fetch fresh water.',
    msg_poured: 'You water the soil with the fresh water.',

    // ---- Farming messages ----
    msg_no_energy: "You're too tired. Rest in your bed.",
    msg_need_tilled: 'Till the soil with the hoe first.',
    msg_occupied: 'Something is already growing here.',
    msg_wrong_season: "{item} won't grow in {season}.",
    msg_harvest: 'Harvested {n} {item}!',
    msg_bag_full: 'Your bag is full.',
    msg_not_field: 'You can only farm inside your fields.',
    msg_fallow: 'This field is resting this chapter (fallow): nothing can be planted here.',

    // ---- Shipping ----
    msg_shipped: 'Shipped {n} {item}. You will get {price} tomorrow.',
    msg_ship_nothing: 'Hold a crop and use the bin to sell it.',
    msg_ship_cant: "{item} can't be sold.",

    // ---- Day / sleep ----
    sleep_prompt: 'Go to sleep? This ends the day and saves your game.',
    yes: 'Yes',
    no: 'No',
    morning: 'Good morning! Day {day} of {season}.',
    morning_earned: 'You earned {money} from shipping.',
    morning_rain: "It's raining.",
    rain_watered: 'The rain has watered your field.',
    season_start: 'A new season: {season}! Some crops may wither.',
    // Chapters of the player's life (data/chapters.js)
    chapter_later: '{years} years later...',
    chapter_start: 'Chapter {n}: {title}',
    chapter_arrival: 'Arrival',
    chapter_settling: 'Settling In',
    chapter_family: 'Family',
    chapter_growing: 'Growing Up',
    chapter_school: 'School Days',
    chapter_coming_of_age: 'Coming of Age',
    chapter_handing_on: 'Handing On',
    chapter_elder: 'Elder',
    passed_out: 'You stayed up too late and fell asleep where you stood...',
    saved: 'Game saved.',
    save_failed: 'Could not save the game!',

    // ---- Shop ----
    shop_seeds_title: "Pa Sorie's seeds - you have {money}",
    shop_item: '{item} - {price}',
    shop_off_season: '{item} - {price} (not this season)',
    shop_leave: 'Leave',
    shop_bought: 'Bought 1 {item}.',
    shop_no_money: "You don't have enough cowries.",

    // ---- Gifts ----
    gift_liked: 'Ah, {item}! I love it. Tenki!',
    gift_ok: 'Thank you for the {item}.',
    gift_already: 'You have already given me something today.',

    // ---- Signs ----
    sign_field: 'YOUR FIELD: Till with the hoe, plant seeds, and water them every day it does not rain.',
    sign_village: 'NOTICE: Pa Sorie sells seeds at the market stall. Market prices are fair!',

    // ---- Character creation ----
    create_title: 'Plenty Heaps',
    create_subtitle: 'Make your farmer',
    create_body: 'Body',
    create_skin: 'Skin',
    create_hair: 'Hair',
    create_hair_color: 'Hair colour',
    create_face: 'Face',
    create_clothes: 'Clothes',
    create_head: 'Head',
    create_done: 'Start farming!',
    create_help_keys: 'Up / Down: choose a row.  Left / Right: change it.  Space: start.',
    create_help_touch: 'Tap a colour or an arrow to change your farmer.',
    outfit_traditional: 'Traditional',
    outfit_modern: 'Modern',
    face_none: 'Plain',
    face_blush: 'Blush',
    face_blush_light: 'Light blush',
    head_none: 'Nothing',
    body_m: 'Boy',
    body_f: 'Girl',
    hair_none: 'Shaved',
    hair_curls: 'Curls',
    hair_flattop: 'Flat top',
    hair_twists: 'Twists',
    hair_spiky: 'Spiky',
    hair_puffs: 'Puffs',
    hair_toppuff: 'Top puff',
    hair_braid: 'Braid',
    hair_cornrows: 'Cornrows',
    hair_bun: 'Bun',
    hair_ponytail: 'Ponytail',
    hair_bob: 'Bob',
    hair_mohawk: 'Mohawk',
    hair_elder: 'Short grey',

    // ---- Intro (shown once in a new game) ----
    intro_1: 'Welcome to Plenty Heaps, your new farm by the sea!',
    intro_2: 'Make heaps with your hoe, plant seeds, and sell your harvest in the shipping crate for cowries.',
    intro_keys: 'Keys: arrows or WASD to move. SPACE to use or talk. 1-9 / Q E to pick an item. X to close.',
    intro_touch: 'Use the pad to move, A to use or talk, B to close. Tap an item to pick it.',

    // ---- Villagers ----
    npc_kadi: 'Aunty Kadi',
    npc_sorie: 'Pa Sorie',
    npc_brima: 'Pa Brima',
    kadi_s1: 'Kushe! You must be the new farmer. Welcome to our village.',
    kadi_s2: 'The fishermen went out before sunrise. The sea is calm today.',
    kadi_f1: 'Kushe, my friend! How di bodi?',
    kadi_f2: 'The krain krain from your farm made my sauce so sweet!',
    kadi_c1: 'You are like family now. Come and eat with us on Sunday.',
    kadi_rainy: 'The rains are here. Plant your maize and groundnut now!',
    kadi_dry: 'In the dry season you must water every day. Pepper loves the heat.',
    kadi_bigrain: 'The Big Rain is the hungry season. Keep some of your harvest to eat.',
    brima_teach1: 'Eh! You waded across the sandbar? The tide is turning - soon that water will be over your head.',
    brima_teach2: 'Come, put your belly on the water like this. Kick your legs, pull with your arms. Again. Again!',
    brima_teach3: 'Now you can swim. Deep water won\'t stop you - but the open sea is still too strong for anybody.',
    brima_s1: 'The fish come close to the island when the tide is high.',
    brima_s2: 'Watch the tide, or you will be sleeping on my island tonight!',
    brima_f1: 'You swim better every day.',
    brima_c1: 'Bring me cassava and I will tell you where the big fish hide.',
    sorie_s1: 'Kushe. I am Sorie. I sell good seed - come and look.',
    sorie_f1: 'Ah, my best customer! Your field is looking fine.',
    sorie_c1: 'Everyone at the market is talking about your harvest!',

    // ---- When a saved farm can't be loaded (ui/saveProblem.js) ----
    save_problem_title: "Your farm couldn't be loaded",
    save_problem_damaged: "Your saved farm is damaged, so it can't be read. It's kept as it is until you choose to start a new farm.",
    save_problem_newer: 'Your farm was saved by a newer version of Plenty Heaps. Play it on a device with the newer version, or ask your teacher to update the game.',
    save_problem_older: 'Your farm was saved by an older test version of Plenty Heaps, which this version can\'t read. Start a new farm to play on.',
    save_problem_unsaved: 'You can play, but nothing will be saved this time.',
    save_play_without: 'Play without saving',
    save_new_farm: 'Start a new farm'
  };

  FS.Strings = {
    lang: 'en',
    en: en
    // fr: { ... }   <- add translations here
  };

  /** Look up a string and fill in {placeholders}. */
  FS.t = function (key, params) {
    const table = FS.Strings[FS.Strings.lang] || en;
    let s = table[key];
    if (s === undefined) s = en[key];
    if (s === undefined) return key; // makes missing strings easy to spot
    if (params) {
      s = s.replace(/\{(\w+)\}/g, function (m, name) {
        return params[name] !== undefined ? String(params[name]) : m;
      });
    }
    return s;
  };

  /** Convenience: the translated name of an item, by key or id. */
  FS.itemName = function (keyOrId) {
    const item = typeof keyOrId === 'number' ? FS.Items.byId(keyOrId) : FS.Items.get(keyOrId);
    return item ? FS.t('item_' + item.key) : '?';
  };
})(FarmSim);
