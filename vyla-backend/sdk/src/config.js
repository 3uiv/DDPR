// jolene :(

export const SOURCES = [

    {
        key: '02movie',
        label: '02Movie',
        sourceFile: '02movie',
        proxyParam: '02m',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /02movie\.com/i,
            headers: {
                Referer: 'https://02movie.com/',
                Origin: 'https://02movie.com',
            },
        }],
    },

    {
        key: '3eyedraven',
        label: '3eyedraven',
        sourceFile: '3eyedraven',
        proxyParam: '3er',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: false,
        cdnHeaders: [{
            pattern: /3eyedraven\.watch/i,
            headers: {
                Referer: 'https://3eyedraven.watch/',
                Origin: 'https://3eyedraven.watch',
            },
        }],
    },

    {
        key: '4khdhub',
        label: '4KHDHub',
        sourceFile: '4khdhub',
        proxyParam: '4kh',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /4khdhub\.click|hubcloud\.mov|hubcloud\.cx/i,
            headers: {
                Referer: 'https://4khdhub.click/',
                Origin: 'https://4khdhub.click',
            },
        }],
    },

    {
        key: '4movies',
        label: '4Movies',
        sourceFile: '4movies',
        proxyParam: '4m',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /4movie\.in|aapanel\.devcorp\.me/i,
            headers: {
                Referer: 'https://4movie.in/',
                Origin: 'https://4movie.in',
            },
        }],
    },

    {
        key: '1337embed',
        label: '1337Embed',
        sourceFile: '1337embed',
        proxyParam: '1337',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        skipProxy: true,
        cdnHeaders: [{
            pattern: /1337embed\.wtf|totallynotsegments\.site|vumeto\.live|raildock\.dev/i,
            headers: {
                Referer: 'https://1337embed.wtf/',
                Origin: 'https://1337embed.wtf',
            },
        }],
    },

    {
        key: '111477',
        label: '111477',
        sourceFile: '111477',
        proxyParam: 'a11',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /111477\.xyz/i,
            headers: {
                Referer: 'https://st.111477.xyz/',
                Origin: 'https://st.111477.xyz',
            },
        }],
    },

    {
        key: 'aether',
        label: 'Aether',
        sourceFile: 'aether',
        proxyParam: 'aet',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /raccoonunbutteredbagel\.zip|1x2\.space|kaxate\.fun|mechanicalserenity\.xyz|reelvault\.click|visionaryfounderslab\.site|goldenkite\.top|aether\.ist/i,
            headers: {
                Referer: 'https://aether.st/',
                Origin: 'https://aether.st',
            },
        }],
    },

    {
        key: 'anikoto',
        label: 'Anikoto',
        sourceFile: 'anikoto',
        proxyParam: 'ako',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /megaplay\.buzz|shiora\.top|nexabloom\.top/i,
            headers: {
                Referer: 'https://megaplay.buzz/',
                Origin: 'https://megaplay.buzz',
            },
        }],
    },

    {
        key: 'animeparadise',
        label: 'AnimeParadise',
        sourceFile: 'animeparadise',
        proxyParam: 'ap',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: false,
        dedicated: true,
        cdnHeaders: [{
            pattern: /animeparadise\.moe/i,
            headers: {
                Referer: 'https://animeparadise.moe/',
                Origin: 'https://animeparadise.moe',
            },
        }],
    },

    {
        key: 'anixo',
        label: 'Anixo',
        sourceFile: 'anixo',
        proxyParam: 'anx',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: false,
        dedicated: true,
        cdnHeaders: [{
            pattern: /anixo\.buzz/i,
            headers: {
                Referer: 'https://anixo.buzz/',
                Origin: 'https://anixo.buzz',
            },
        }],
    },

    {
        key: 'anizone',
        label: 'AniZone',
        sourceFile: 'anizone',
        proxyParam: 'anz',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /anizone\.to/i,
            headers: {
                Referer: 'https://anizone.to/',
                Origin: 'https://anizone.to',
            },
        }],
    },

    {
        key: 'anthra',
        label: 'Anthra',
        sourceFile: 'anthra',
        proxyParam: 'ant',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /anthra\.to|shegu\.net|streamflix\.one/i,
            headers: {
                Referer: 'https://player.anthra.to/',
                Origin: 'https://player.anthra.to',
            },
        }],
    },

    {
        key: 'anilight',
        label: 'AniLight',
        sourceFile: 'anilight',
        proxyParam: 'anl',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /anilight\.live/i,
            headers: {
                Referer: 'https://anilight.live/',
                Origin: 'https://anilight.live',
            },
        }],
    },

    {
        key: 'animeheaven',
        label: 'AnimeHeaven',
        sourceFile: 'animeheaven',
        proxyParam: 'ah',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /animeheaven\.me/i,
            headers: {
                Referer: 'https://animeheaven.me/',
                Origin: 'https://animeheaven.me',
            },
        }],
    },

    {
        key: 'anv',
        label: 'ANV',
        sourceFile: 'anv',
        proxyParam: 'anv',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /anv\.to/i,
            headers: {
                Referer: 'https://anv.to/',
                Origin: 'https://anv.to',
            },
        }],
    },

    {
        key: 'arc018',
        label: 'Arc018',
        sourceFile: 'arc018',
        proxyParam: 'arc',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        skipProxy: true,
        cdnHeaders: [{
            pattern: /vmptp\.online|vmpx\.online|kaembed\.net|vidmoly\.me|arc018\.stream/i,
            headers: {
                Referer: 'https://kaembed.net/',
                Origin: 'https://kaembed.net',
            },
        }],
    },

    {
        key: 'autoembed',
        label: 'AutoEmbed',
        sourceFile: 'autoembed',
        proxyParam: 'ae',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /nextgencloudfabric\.com|vaplayer\.ru|autoembed\.me/i,
            headers: {
                Referer: 'https://nextgencloudfabric.com/',
                Origin: 'https://nextgencloudfabric.com',
            },
        }],
    },

    {
        key: 'bikiniflix',
        label: 'BikiniFlix',
        sourceFile: 'bikiniflix',
        proxyParam: 'bfx',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /bikiniflix\.xyz/i,
            headers: {
                Referer: 'https://bikiniflix.xyz/',
                Origin: 'https://bikiniflix.xyz',
            },
        }],
    },

    {
        key: 'bmovies',
        label: 'bMovies',
        sourceFile: 'bmovies',
        proxyParam: 'bmv',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /movies\.banime\.top|hakunaymatata\.com/i,
            headers: {
                Referer: 'https://movies.banime.top/',
                Origin: 'https://movies.banime.top',
            },
        }],
    },

    {
        key: 'braflix',
        label: 'Braflix',
        sourceFile: 'braflix',
        proxyParam: 'bf',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /braflix\.dev/i,
            headers: {
                Referer: 'https://braflix.dev/',
                Origin: 'https://braflix.dev',
            },
        }],
    },

    {
        key: 'castle',
        label: 'Castle',
        sourceFile: 'castle',
        proxyParam: 'cst',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /hlowb\.com|hscow\.com/i,
            headers: {
                Referer: 'https://api.hlowb.com/',
                Origin: 'https://api.hlowb.com',
            },
        }],
    },

    {
        key: 'chillflix',
        label: 'ChillFlix',
        sourceFile: 'chillflix',
        proxyParam: 'cf',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /chillflix\.pw|chillflix\.lol|nextgencloudfabric\.com/i,
            headers: {
                Referer: 'https://www.chillflix.pw/',
                Origin: 'https://www.chillflix.pw',
            },
        }],
    },

    {
        key: 'cinejoy',
        label: 'Cinejoy',
        sourceFile: 'cinejoy',
        proxyParam: 'cj',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /cinejoy\.pk|wing\.st/i,
            headers: {
                Referer: 'https://cinejoy.pk/',
                Origin: 'https://cinejoy.pk',
            },
        }],
    },

    {
        key: 'cinemaos',
        label: 'CinemaOS',
        sourceFile: 'cinemaos',
        proxyParam: 'cos',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /cinemaos\.live/i,
            headers: {
                Referer: 'https://cinemaos.live/',
                Origin: 'https://cinemaos.live',
            },
        }],
    },

    {
        key: 'cinevu',
        label: 'Cinevu',
        sourceFile: 'cinevu',
        proxyParam: 'cv',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /cinevu\.icu|weathered-hat-07f9\.workers\.dev|movisu\.app/i,
            headers: {
                Referer: 'https://movisu.app/',
                Origin: 'https://movisu.app',
            },
        }],
    },

    {
        key: 'cinezo',
        label: 'Cinezo',
        sourceFile: 'cinezo',
        proxyParam: 'cz',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /flikhub\.net|punkflix\.net|cinezo\.live/i,
            headers: {
                Referer: 'https://player.cinezo.live/',
                Origin: 'https://player.cinezo.live',
            },
        }],
    },

    {
        key: 'cno',
        label: 'Cno',
        sourceFile: 'cno',
        proxyParam: 'cno',
        timeout: 25000,
        jitter: 300,
        retries: 1,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /beta\.cno\.to/i,
            headers: {
                Referer: 'https://beta.cno.to/',
                Origin: 'https://beta.cno.to',
            },
        }, {
            pattern: /cno\.to/i,
            headers: {
                Referer: 'https://cno.to/',
                Origin: 'https://cno.to',
            },
        }, {
            pattern: /dexter\.pw/i,
            headers: {
                Referer: 'https://dexter.pw/',
                Origin: 'https://dexter.pw',
            },
        }, {
            // Observed in the user's CNO playback response as its HLS CDN.
            pattern: /(^|\\.)rentasolarpanel\\.top$/i,
            headers: {
                Referer: 'https://cno.to/',
                Origin: 'https://cno.to',
            },
        }],
    },

    {
        key: 'cyneva',
        label: 'Cyneva',
        sourceFile: 'cyneva',
        proxyParam: 'cyn',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /cyneva\.space|cursed\.st|daoban\.lol|bright67\.online|lightspeed\.st|planetaryodyssey\.xyz|phim1280\.tv|hakunaymatata\.com/i,
            headers: {
                Referer: 'https://cyneva.space/',
                Origin: 'https://cyneva.space',
            },
        }],
    },

    {
        key: 'flaxmovies',
        label: 'FlaxMovies',
        sourceFile: 'flaxmovies',
        proxyParam: 'fx',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /themoviebox\.uk|vidrock\.|orbitingdreams\.xyz|fastcloud\.live|deton444eik\.com/i,
            headers: {
                Referer: 'https://themoviebox.uk/',
                Origin: 'https://themoviebox.uk',
            },
        }],
    },

    {
        key: 'fmovies4u',
        label: 'Fmovies4U',
        sourceFile: 'fmovies4u',
        proxyParam: 'fm4u',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /fmfau\.com/i,
            headers: {
                Referer: 'https://fmfau.com/',
                Origin: 'https://fmfau.com',
            },
        }],
    },

    {
        key: 'framextv',
        label: 'FrameXTV',
        sourceFile: 'framextv',
        proxyParam: 'fxt',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /framextv\.cc|framextv\.tech|dragonballzfans\.xyz|streamos\.top|workers\.dev|films365\.org/i,
            headers: {
                Referer: 'https://framextv.cc/',
                Origin: 'https://framextv.cc',
            },
        }],
    },

    {
        key: 'fsonline',
        label: 'FSOnline',
        sourceFile: 'fsonline',
        proxyParam: 'fo',
        timeout: 20000,
        retries: 1,
        jitter: 0,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /vmpx\.online|fsonline\.app/i,
            headers: {
                Referer: 'https://player.fsonline.app/',
                Origin: 'https://player.fsonline.app',
            },
        }],
    },

    {
        key: 'fsplus',
        label: 'FSPlus',
        sourceFile: 'fsplus',
        proxyParam: 'fs',
        timeout: 30000,
        jitter: 500,
        retries: 1,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /fs\.plus\.net\.bd/i,
            headers: {
                Referer: 'https://fs.plus.net.bd/',
                Origin: 'https://fs.plus.net.bd',
            },
        }],
    },

    {
        key: 'fusionmovies',
        label: 'FusionMovies',
        sourceFile: 'fusionmovies',
        proxyParam: 'fmv',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /loadshare\.org/i,
            headers: {
                Referer: 'https://www4.fusionmovies.to/',
                Origin: 'https://www4.fusionmovies.to',
            },
        }],
    },

    {
        key: 'hdhub',
        label: 'HDHub',
        sourceFile: 'hdhub',
        proxyParam: 'hdh',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /hdhub\.thevolecitor\.qzz\.io/i,
            headers: {
                Referer: 'https://hdhub.thevolecitor.qzz.io/',
                Origin: 'https://hdhub.thevolecitor.qzz.io',
            },
        }],
    },

    {
        key: 'hdplay4u',
        label: 'HDPlay4u',
        sourceFile: 'hdplay4u',
        proxyParam: 'hp4u',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /hdplay4u\.tv|furiosamedia\.vip/i,
            headers: {
                Referer: 'https://hdplay4u.tv/',
                Origin: 'https://hdplay4u.tv',
            },
        }],
    },

    {
        key: 'hicine',
        label: 'Hicine',
        sourceFile: 'hicine',
        proxyParam: 'hc',
        timeout: 30000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /hicine\.sbs|grekot\.workers\.dev|yolku\.workers\.dev|vcloud\.beer/i,
            headers: {
                Referer: 'https://api.hicine.sbs/',
                Origin: 'https://api.hicine.sbs',
            },
        }],
    },

    {
        key: 'hexa',
        label: 'Hexa',
        sourceFile: 'hexa',
        proxyParam: 'hx',
        timeout: 30000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /hexa\.su|flixer\.su/i,
            headers: {
                Referer: 'https://hexa.su/',
                Origin: 'https://hexa.su',
            },
        }],
    },

    {
        key: 'kickassanime',
        label: 'KickAssAnime',
        sourceFile: 'kickassanime',
        proxyParam: 'kaa',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /blogger\.com|googlevideo\.com|kickassanime\.com\.es/i,
            headers: {
                Referer: 'https://www.blogger.com/',
                Origin: 'https://www.blogger.com',
            },
        }],
    },

    {
        key: 'kidekhbohd',
        label: 'KiDekhboHD',
        sourceFile: 'kidekhbohd',
        proxyParam: 'kd',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /kidekhbohd\.me/i,
            headers: {
                Referer: 'https://kidekhbohd.me/',
                Origin: 'https://kidekhbohd.me',
            },
        }],
    },

    {
        key: 'hyper',
        label: 'Hyper',
        sourceFile: 'hyper',
        proxyParam: 'hyp',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /hakunaymatata\.com/i,
            headers: {
                Referer: 'https://mzfi.me/',
                Origin: 'https://mzfi.me',
            },
        }],
    },

    {
        key: 'insertunit',
        label: 'InsertUnit',
        sourceFile: 'insertunit',
        proxyParam: 'iu',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /insertunit\.ws|interkh\.com/i,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                Referer: 'https://api.insertunit.ws/',
                Origin: 'https://api.insertunit.ws',
            },
        }],
    },

    {
        key: 'kisskh',
        label: 'KissKH',
        sourceFile: 'kisskh',
        proxyParam: 'kk',
        timeout: 30000,
        jitter: 500,
        retries: 1,
        dedicated: true,
        cdnHeaders: [{
            pattern: /cdnvideo11\.shop|kisskh\.do/i,
            headers: {
                Referer: 'https://kisskh.do/',
                Origin: 'https://kisskh.do',
            },
        }],
    },

    {
        key: 'lemovie',
        label: 'LEMovie',
        sourceFile: 'lemovie',
        proxyParam: 'lem',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /lemovie\.site/i,
            headers: {
                Referer: 'https://embed.lemovie.site/',
                Origin: 'https://embed.lemovie.site',
            },
        }],
    },

    {
        key: 'levidia',
        label: 'LeVidia',
        sourceFile: 'levidia',
        proxyParam: 'lv',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /wootly\.ch|nebula\.to|jabroni\.mov|levidia\.ch/i,
            headers: {
                Referer: 'https://web.wootly.ch/',
                Origin: 'https://web.wootly.ch',
            },
        }],
    },

    {
        key: 'lime',
        label: 'Lime',
        sourceFile: 'lime',
        proxyParam: 'lm2',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /lime\.sarl|scrapethisalldaystillwontfixyourtrashysite\.lol/i,
            headers: {
                Referer: 'https://lime.sarl/',
                Origin: 'https://lime.sarl',
            },
        }],
    },

    {
        key: 'lmscript',
        label: 'LMScript',
        sourceFile: 'lmscript',
        proxyParam: 'lmsc',
        timeout: 20000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /cavagathens\.shop|lmscript\.xyz/i,
            headers: {
                Referer: 'https://lookmovie2.to/',
                Origin: 'https://lookmovie2.to',
            },
        }],
    },

    {
        key: 'lookmovie',
        label: 'LookMovie',
        sourceFile: 'lookmovie',
        proxyParam: 'lm',
        timeout: 20000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        verifyHeaders: {
            'Accept-Language': 'en-US,en;q=0.9',
        },
        cdnHeaders: [{
            pattern: /cavagathens\.shop|lookmovie2\.to|lookmovie\.foundation/i,
            headers: {
                Referer: 'https://www.lookmovie2.to/',
                Origin: 'https://www.lookmovie2.to',
            },
        }],
    },

    {
        key: 'meowtv',
        label: 'MeowTV',
        sourceFile: 'meowtv',
        proxyParam: 'mtv',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /meowtv\.ru/i,
            headers: {
                Referer: 'https://meowtv.ru/',
                Origin: 'https://meowtv.ru',
            },
        }],
    },

    {
        key: 'movenerds',
        label: 'MoverNerds',
        sourceFile: 'movenerds',
        proxyParam: 'mnr',
        timeout: 30000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /movenerds\.space/i,
            headers: {
                Referer: 'https://movenerds.space/',
                Origin: 'https://movenerds.space',
            },
        }],
    },

    {
        key: 'movienerds',
        label: 'MovieNerds',
        sourceFile: 'movienerds',
        proxyParam: 'mvi',
        timeout: 35000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /movienerds\.online|planetaryodyssey\.xyz|fcxmb\.com/i,
            headers: {
                Referer: 'https://vidrock.net/',
                Origin: 'https://vidrock.net',
            },
        }],
    },

    {
        key: 'movy',
        label: 'Movy',
        sourceFile: 'movy',
        proxyParam: 'mv',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /wecollege\.net|movy\.sx|goldenkite\.top/i,
            headers: {
                Referer: 'https://www.movy.sx/',
                Origin: 'https://www.movy.sx',
            },
        }],
    },

    {
        key: 'mynimeku',
        label: 'Mynimeku',
        sourceFile: 'mynimeku',
        proxyParam: 'mnk',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /mydriveku\.my\.id|mynimeku\.com/i,
            headers: {
                Referer: 'https://www.mynimeku.com/',
                Origin: 'https://www.mynimeku.com',
            },
        }],
    },

    {
        key: 'netmirror',
        label: 'NetMirror',
        sourceFile: 'netmirror',
        proxyParam: 'nm',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /hakunaymatata\.com|mzfi\.me|netmirror\.gold/i,
            headers: {
                Referer: 'https://mzfi.me/',
                Origin: 'https://mzfi.me',
            },
        }],
    },

    {
        key: 'netplayz',
        label: 'NetPlayz',
        sourceFile: 'netplayz',
        proxyParam: 'npz',
        timeout: 30000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /fcxmb\.com|hscow\.com/i,
            headers: {
                Referer: 'https://netplayz.icu/',
                Origin: 'https://netplayz.icu',
            },
        }],
    },

    {
        key: 'nhdapi',
        label: 'NHD',
        sourceFile: 'nhdapi',
        proxyParam: 'nhd',
        timeout: 25000,
        jitter: 500,
        retries: 1,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /nhdapi\.com/i,
            headers: {
                Referer: 'https://nhdapi.com/',
                Origin: 'https://nhdapi.com',
            },
        }],
    },

    {
        key: 'pengu',
        label: 'Pengu',
        sourceFile: 'pengu',
        proxyParam: 'pg',
        timeout: 25000,
        jitter: 500,
        retries: 1,
        multiUrl: true,
        disabled: false,
    },

    {
        key: 'play4u',
        label: 'Play4u',
        sourceFile: 'play4u',
        proxyParam: 'p4u',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /play4u\.org/i,
            headers: {
                Referer: 'https://play4u.org/',
                Origin: 'https://play4u.org',
            },
        }],
    },

    {
        key: 'purstream',
        sourceFile: 'purstream',
        label: 'Purstream',
        proxyParam: 'ps',
        timeout: 20000,
        jitter: 500,
        retries: 2,
        dedicated: true,
        cdnHeaders: [{
            pattern: /purstream\.ad|finepulfe\.xyz/i,
            headers: {
                Referer: 'https://purstream.ad/',
                Origin: 'https://purstream.ad',
            },
        }],
    },

    {
        key: 'radicalmovies',
        label: 'RadicalMovies',
        sourceFile: 'radicalmovies',
        proxyParam: 'rm',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        skipProxy: true,
        cdnHeaders: [{
            pattern: /radicalmovies\.org/i,
            headers: {
                Referer: 'https://radicalmovies.org/',
                Origin: 'https://radicalmovies.org',
            },
        }],
    },

    {
        key: 'reanime',
        label: 'ReAnime',
        sourceFile: 'reanime',
        proxyParam: 'rea',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /flixcloud\.cc/i,
            headers: {
                Referer: 'https://flixcloud.cc/',
                Origin: 'https://flixcloud.cc',
            },
        }],
    },

    {
        key: 'showbox',
        label: 'FEB',
        sourceFile: 'showbox',
        proxyParam: 'sbx',
        timeout: 30000,
        jitter: 500,
        retries: 1,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /febbox\.com|showbox\.media|shegu\.net/i,
            headers: {
                Referer: 'https://www.febbox.com/',
                Origin: 'https://www.febbox.com',
            },
        }],
    },

    {
        key: 'spacedom',
        label: 'Spacedom',
        sourceFile: 'spacedom',
        proxyParam: 'sd',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /spacedom\.(?:live|fun)/i,
            headers: {
                Referer: 'https://spacedom.live/',
                Origin: 'https://spacedom.live',
            },
        }],
    },

    {
        key: 'stardusty',
        label: 'Stardusty',
        sourceFile: 'stardusty',
        proxyParam: 'std',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /stardusty\.net|hscow\.com|fcxmb\.com|planetaryodyssey\.xyz/i,
            headers: {
                Referer: 'https://stardusty.net/',
                Origin: 'https://stardusty.net',
            },
        }],
    },

    {
        key: 'streamrip',
        label: 'Streamrip',
        sourceFile: 'streamrip',
        proxyParam: 'srip',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /streamrip\.fun/i,
            headers: {
                Referer: 'https://streamrip.fun/',
                Origin: 'https://streamrip.fun',
            },
        }],
    },

    {
        key: 'subsl',
        label: 'SubSL',
        sourceFile: 'subsl',
        proxyParam: 'sbl',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /subsl\.top|fbcdn\.net|trycloudflare\.com/i,
            headers: {
                Referer: 'https://subsl.top/',
                Origin: 'https://subsl.top',
            },
        }],
    },

    {
        key: 'taroflix',
        label: 'TaroFlix',
        sourceFile: 'taroflix',
        proxyParam: 'tf',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /starkio\.cyou|taroflix\.net|workers\.dev/i,
            headers: {
                Referer: 'https://taroflix.net/',
                Origin: 'https://taroflix.net',
            },
        }],
    },

    {
        key: 'tattooin',
        label: 'Tattooin',
        sourceFile: 'tattooin',
        proxyParam: 'tt',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /tattooin\.ru/i,
            headers: {
                Referer: 'https://tattooin.ru/',
                Origin: 'https://tattooin.ru',
            },
        }],
    },

    {
        key: 'thugtv',
        label: 'ThugTV',
        sourceFile: 'thugtv',
        proxyParam: 'tv',
        timeout: 30000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /thugtv\.st|thugtv\.online|thugtvrelay\.icu|thugworker\.workers\.dev|hscow\.com|fcxmb\.com/i,
            headers: {
                Referer: 'https://thugtv.st/',
                Origin: 'https://thugtv.st',
            },
        }],
    },

    {
        key: 'todaytvseries',
        label: 'TodayTVSeries',
        sourceFile: 'todaytvseries',
        proxyParam: 'tts',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /todaytvseries1\.com/i,
            headers: {
                Referer: 'https://www.todaytvseries1.com/',
                Origin: 'https://www.todaytvseries1.com',
            },
        }],
    },

    {
        key: 'toonix',
        label: 'Toonix',
        sourceFile: 'toonix',
        proxyParam: 'tnx',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /toonix\.bond/i,
            headers: {
                Referer: 'https://toonix.bond/',
                Origin: 'https://toonix.bond',
            },
        }],
    },

    {
        key: 'torrentio',
        label: 'Torrentio',
        sourceFile: 'torrentio',
        proxyParam: 'tio',
        timeout: 30000,
        jitter: 500,
        retries: 1,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /torrentio\.to|fcxmb\.com/i,
            headers: {
                Referer: 'https://stream.vidplay.to/',
                Origin: 'https://stream.vidplay.to',
            },
        }],
    },

    {
        key: 'tungtube',
        label: 'TungTube',
        sourceFile: 'tungtube',
        proxyParam: 'tng',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /tung\.download/i,
            headers: {
                Referer: 'https://media.tung.download/',
                Origin: 'https://media.tung.download',
            },
        }],
    },

    {
        key: 'vegamovies',
        label: 'Vegamovies',
        sourceFile: 'vegamovies',
        proxyParam: 'vmv',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /vegamovies\.com|downloads\.googleusercontent\.com/i,
            headers: {
                Referer: 'https://vegamovies.com/',
                Origin: 'https://vegamovies.com',
            },
        }],
    },

    {
        key: 'vegaplay',
        label: 'VegaPlay',
        sourceFile: 'vegaplay',
        proxyParam: 'vgp',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /vegaplay\.im/i,
            headers: {
                Referer: 'https://vegaplay.im/',
                Origin: 'https://vegaplay.im',
            },
        }],
    },

    {
        key: 'vidapi',
        label: 'VidAPI',
        sourceFile: 'vidapi',
        proxyParam: 'va',
        timeout: 25000,
        jitter: 500,
        retries: 1,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /vaplayer\.ru|streamimdb\.ru|nextgencloudfabric\.com|stellarconductornexus\.com|naturalwoodfinishes\.space|marshlandbirds\.space/i,
            headers: {
                Referer: 'https://stellarconductornexus.com/',
                Origin: 'https://stellarconductornexus.com',
            },
        }],
    },

    {
        key: 'vidcloud',
        label: 'VidCloud',
        sourceFile: 'vidcloud',
        proxyParam: 'vcl',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: false,
        dedicated: true,
        cdnHeaders: [{
            pattern: /vidcloud\.sbs/i,
            headers: {
                Referer: 'https://vidcloud.sbs/',
                Origin: 'https://vidcloud.sbs',
            },
        }],
    },

    {
        key: 'vidlink',
        label: 'Vidlink',
        sourceFile: 'vidlink',
        proxyParam: 'vl',
        timeout: 20000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /vidlink\.pro|hakunaymatata\.com|fzmovies\.cms/i,
            headers: {
                Referer: 'https://vidlink.pro/',
                Origin: 'https://vidlink.pro',
            },
        }],
    },

    {
        key: 'vidly',
        label: 'Vidly',
        sourceFile: 'vidly',
        proxyParam: 'vdly',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /rousav\.tech|hakunaymatata\.com|johndoesdmc\.workers\.dev|vidly\.pro/i,
            headers: {
                Referer: 'https://vidly.pro/',
                Origin: 'https://vidly.pro',
            },
        }],
    },

    {
        key: 'vidnext',
        label: 'VidNext',
        sourceFile: 'vidnext',
        proxyParam: 'vn',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /vidnext\.pro|whoareyoucdn\.lol|layoutofnon\.lol/i,
            headers: {
                Referer: 'https://vidnext.pro/',
                Origin: 'https://vidnext.pro',
            },
        }],
    },

    {
        key: 'vidora',
        label: 'Vidora',
        sourceFile: 'vidora',
        proxyParam: 'vd',
        timeout: 30000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /hls\.lol|vidora\.ac|hakunaymatata\.com|totallyacdn\.fun/i,
            headers: {
                Referer: 'https://vidora.ac/',
                Origin: 'https://vidora.ac',
            },
        }],
    },

    {
        key: 'vidprime',
        label: 'VidPrime',
        sourceFile: 'vidprime',
        proxyParam: 'vp',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /vidprime\.top|layoutofnon\.lol/i,
            headers: {
                Referer: 'https://vidprime.top/',
                Origin: 'https://vidprime.top',
            },
        }],
    },

    {
        key: 'vidrift',
        label: 'ViDrift',
        sourceFile: 'vidrift',
        proxyParam: 'vdr',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /vidrift\.in|vidrift\.net/i,
            headers: {
                Referer: 'https://embed.vidrift.in/',
                Origin: 'https://embed.vidrift.in',
            },
        }],
    },

    {
        key: 'vidsrcmov',
        label: 'VidSrc',
        sourceFile: 'vidsrcmov',
        proxyParam: 'vsm',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /vidsrc\.mov|vidsrc\.sh|stellarconductornexus\.com|naturalwoodfinishes\.space|marshlandbirds\.space|simplewaysimproveindoorairquality\.space/i,
            headers: {
                Referer: 'https://stellarconductornexus.com/',
                Origin: 'https://stellarconductornexus.com',
            },
        }],
    },

    {
        key: 'vidy',
        label: 'Vidy',
        sourceFile: 'vidy',
        proxyParam: 'vy',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /wecollege\.net|vidy\.st/i,
            headers: {
                Referer: 'https://www.vidy.st/',
                Origin: 'https://www.vidy.st',
            },
        }],
    },

    {
        key: 'vidzee',
        label: 'VidZee',
        sourceFile: 'vidzee',
        proxyParam: 'vz',
        timeout: 20000,
        sourcesTimeout: 10000,
        jitter: 400,
        retries: 3,
        dedicated: true,
        verifyHeaders: {
            Accept: '/',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: 'https://player.vidzee.wtf',
            Origin: 'https://player.vidzee.wtf',
        },
        cdnHeaders: [{
            pattern: /vidzee\.wtf/i,
            headers: {
                Referer: 'https://player.vidzee.wtf/',
                Origin: 'https://player.vidzee.wtf',
            },
        }],
    },

    {
        key: 'vpn84',
        label: 'VPN84',
        sourceFile: 'vpn84',
        proxyParam: 'v84',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [{
            pattern: /vpn84\.xyz/i,
            headers: {
                Referer: 'https://player.vpn84.xyz/',
                Origin: 'https://player.vpn84.xyz',
            },
        }],
    },

    {
        key: 'watchly',
        label: 'Watchly',
        sourceFile: 'watchly',
        proxyParam: 'wt',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /bittersweet\.st|watchly\.bz/i,
            headers: {
                Referer: 'https://watchly.bz/',
            },
        }],
    },

    {
        key: 'watchout',
        label: 'Watchout',
        sourceFile: 'watchout',
        proxyParam: 'wo',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /mountainviewfinance\.cfd|vidout\.pages\.dev/i,
            headers: {
                Referer: 'https://vidout.pages.dev/',
                Origin: 'https://vidout.pages.dev',
            },
        }],
    },

    {
        key: 'xpass',
        label: 'XPass',
        sourceFile: 'xpass',
        proxyParam: 'xpass',
        timeout: 50000,
        jitter: 500,
        retries: 1,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /xpass\.top|1x2\.space|shegu\.net|p1m\.workers\.dev|p6l\.workers\.dev/i,
            headers: {
                Referer: 'https://play.xpass.top/',
                Origin: 'https://play.xpass.top',
            },
        }],
    },

    {
        key: 'yastream',
        label: 'YaStream',
        sourceFile: 'yastream',
        proxyParam: 'ya',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        cdnHeaders: [{
            pattern: /tamthai\.de|cdnvideo11\.shop/i,
            headers: {
                Referer: 'https://yastream.tamthai.de/',
                Origin: 'https://yastream.tamthai.de',
            },
        }],
    },

    {
        key: 'yesmovies',
        label: 'YesMovies',
        sourceFile: 'yesmovies',
        proxyParam: 'ym',
        timeout: 25000,
        jitter: 500,
        retries: 2,
        multiUrl: true,
        dedicated: true,
        cdnHeaders: [
            {
                pattern: /ployan\.me/i,
                headers: {
                    Referer: 'https://ployan.me/',
                    Origin: 'https://ployan.me',
                },
            },
            {
                pattern: /giobeqw\.com|s1q2105\.com/i,
                headers: {
                    Referer: 'https://giobeqw.com/',
                    Origin: 'https://giobeqw.com',
                },
            },
        ],
    },

];

export const HEALTH_PROBE_ID = '155';
export const SOURCE_MAP = Object.fromEntries(SOURCES.map(s => [s.key, s]));
export const DEDICATED_SOURCES = SOURCES.filter(s => s.dedicated);
export const AGGREGATOR_SOURCES = SOURCES.filter(s => !s.dedicated);
export default SOURCES;