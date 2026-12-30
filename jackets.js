// Original miniature jackets. The shelf can still override one with a custom cover.
const jackets = (() => {
  const themes = new Map([
    ["A Married Little Christmas",'winter'],
    ["Bad Words",'letter'],
    ["Betting on You",'heart'],
    ["Binding 13",'ball'],
    ["Book Lovers",'book'],
    ["Crowntide",'crown'],
    ["The Cruel Prince",'crown'],
    ["Dangerous Impulses",'lens'],
    ["Deep End",'wave'],
    ["Empire of Flame and Thorns",'flame'],
    ["Fourth Wing",'wing'],
    ["Happily Never After",'ring'],
    ["His & Hers",'lens'],
    ["Iron Flame",'flame'],
    ["It’s Beginning to Look a Lot Like Murder",'winter'],
    ["Lightlark",'sun'],
    ["Love on the Brain",'atom'],
    ["Love, Theoretically",'atom'],
    ["Mindhunter",'lens'],
    ["Mr. Wrong Number",'phone'],
    ["The Sweetest Oblivion",'rose'],
    ["Nightbane",'moon'],
    ["Onyx Storm",'wing'],
    ["Powerful",'heart'],
    ["Quicksilver",'sword'],
    ["Reap & Sow",'flower'],
    ["Rebecca",'house'],
    ["Red Queen",'crown'],
    ["Shadow and Bone",'moon'],
    ["Skyshade",'star'],
    ["The Count of Monte Cristo",'ship'],
    ["The Devil Wears Scrubs",'pulse'],
    ["The Do-Over",'time'],
    ["The Love Wager",'dice'],
    ["The Mindf*ck Series",'sword'],
    ["The Mirror of Infinite Endings",'mirror'],
    ["The Palace of Illusions",'palace'],
    ["The Perfect Marriage",'ring'],
    ["The Serpent and the Wings of Night",'wing'],
    ["The Summer of Broken Rules",'wave'],
    ["This Book Made Me Think of You",'book'],
    ["This Story Might Save Your Life",'microphone'],
    ["Throne of Glass",'sword'],
    ["The Land of Stories: Worlds Collide",'book']
  ]);
  const symbols={
    winter:'M50 10V90M15 30L85 70M15 70L85 30M39 19L50 30L61 19M39 81L50 70L61 81M17 45L31 39L30 24M70 76L69 61L83 55M17 55L31 61L30 76M70 24L69 39L83 45',
    heart:'M50 84C-32 30 36 1 50 36C64 1 132 30 50 84ZM30 30Q24 32 25 40',
    letter:'M12 25H88V76H12ZM12 25L50 57L88 25M12 76L40 49M88 76L60 49',
    ball:'M13 75Q12 10 79 15Q96 18 86 46Q71 88 24 85Q13 84 13 75ZM20 81L81 16M34 46L48 59M44 36L58 49M54 26L68 39',
    book:'M50 33Q34 19 9 24V75Q33 70 50 82Q67 70 91 75V24Q66 19 50 33V82M17 35Q32 33 42 40M83 35Q68 33 58 40M17 46Q32 44 42 51M83 46Q68 44 58 51',
    crown:'M11 30L32 50L50 16L68 50L89 30L78 72H22ZM23 82H77M50 43L58 54L50 65L42 54Z',
    lens:'M66 39A27 27 0 1 1 12 39A27 27 0 1 1 66 39M58 58L85 85M22 39Q23 25 36 22',
    wave:'M7 66Q26 71 37 40Q53 2 83 35Q57 25 60 52Q66 73 93 66M9 79Q28 87 49 75Q67 87 90 79M25 68Q39 63 45 48',
    flame:'M50 89Q1 78 29 32Q28 49 41 50Q56 29 45 10Q72 24 68 50L78 37Q99 79 50 89ZM50 88Q30 79 52 58Q73 77 50 88Z',
    wing:'M15 80Q15 39 88 13Q83 37 54 46L78 39Q72 56 47 61L67 58Q58 74 32 74L15 86M21 74Q34 50 63 34',
    ring:'M52 61A22 22 0 1 1 8 61A22 22 0 1 1 52 61M92 61A22 22 0 1 1 48 61A22 22 0 1 1 92 61M70 39L56 24L63 16H77L84 24ZM56 24H84',
    sun:'M73 50A23 23 0 1 1 27 50A23 23 0 1 1 73 50M50 5V18M50 82V95M5 50H18M82 50H95M18 18L27 27M73 73L82 82M18 82L27 73M73 27L82 18',
    atom:'M90 50A40 14 0 1 1 10 50A40 14 0 1 1 90 50M70 85A40 14 60 1 1 30 15A40 14 60 1 1 70 85M30 85A40 14 120 1 1 70 15A40 14 120 1 1 30 85',
    phone:'M29 12H71Q77 12 77 18V82Q77 88 71 88H29Q23 88 23 82V18Q23 12 29 12ZM43 20H57M47 80H53M34 34H66V56H48L37 65V56H34Z',
    rose:'M51 88V49M51 51Q21 46 27 17L51 29L73 16Q82 44 51 51ZM51 74Q47 54 22 58Q34 78 51 74ZM51 80Q58 62 80 65Q72 83 51 80Z',
    moon:'M77 69A35 35 0 1 1 42 13A37 37 0 0 0 77 69ZM71 15L75 30L89 34L75 38L71 53L67 38L53 34L67 30Z',
    sword:'M44 64V25L50 9L56 25V64M29 70Q50 60 71 70M50 66V88M44 88H56',
    flower:'M50 85V59M50 58C3 78 6 24 36 37C16 1 84 1 64 37C94 24 97 78 50 58ZM50 81Q51 65 75 67Q69 82 50 81Z',
    house:'M10 48L50 15L90 48M20 40V82H80V40M42 82V60H58V82M64 24V14H74V34M46 42H54',
    star:'M50 9L60 37L90 39L67 58L75 88L50 70L25 88L33 58L10 39L40 37Z',
    ship:'M8 63H92L75 80H25ZM49 62V11L16 54H49M58 23L82 54H58ZM18 89H82',
    pulse:'M6 52H31L41 22L57 81L68 42L74 52H94',
    time:'M86 50A36 36 0 1 1 14 50A36 36 0 1 1 86 50M50 25V50L67 61',
    dice:'M20 20H80V80H20ZM34 34H36M64 34H66M49 50H51M34 66H36M64 66H66',
    mirror:'M76 40A26 31 0 1 1 24 40A26 31 0 1 1 76 40M50 71V91M36 89H64M36 42L51 25M43 52L60 33',
    palace:'M12 82H88M18 82V28M12 28L18 14L24 28ZM82 82V28M76 28L82 14L88 28ZM32 82V49H68V82M32 49Q21 36 50 16Q79 36 68 49M43 82Q40 52 50 59Q60 52 57 82',
    microphone:'M36 25A14 14 0 0 1 64 25V50A14 14 0 0 1 36 50ZM24 42V51A26 26 0 0 0 76 51V42M50 77V89M36 89H64M36 31H47M36 41H47'
  };
  return (full,escape)=>{
    const [title,author]=full.split(' — ');
    const motif=themes.get(title);
    if(!motif||!author) return '';
    const i=[...themes.keys()].indexOf(title);
    const hue=(i*137+339)%360;
    const size=title.length>34?10:title.length>22?12:title.length>15?13.5:16;
    return `<span class="wl-art wl-jacket" aria-hidden="true" style="--hue:${hue};--type-size:${size}cqw">
      <span class="wl-jacket-author">${escape(author)}</span>
      <svg viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round"><path d="${symbols[motif]}"/></svg>
      <span class="wl-jacket-title">${escape(title)}</span>
      <span class="wl-ornament">✧ &nbsp; ✦ &nbsp; ✧</span>
    </span>`;
  };
})();
