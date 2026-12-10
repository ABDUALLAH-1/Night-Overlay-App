const NightLinks = {
    discord: "#",
    instagram: "#",
    youtube: "#",
    website: "#"
};

window.LoadingScreenConfig = {
    pageTitle: "NightOS • Night Town RP",
    links: NightLinks,

    assets: {
        backgroundPoster: "./assets/background-poster.jpg",
        logo: "./assets/logo.png",
        music: "./assets/music/late-nights.mp3"
    },

    layout: {
        left: "6.39vw",
        logoTop: "0.7vh",
        navTop: "5.1vh",
        navRight: "6.39vw"
    },

    theme: {
        accent: "#3d65e8",
        accentSoft: "#5577ee",
        white: "#f8fbff",
        muted: "#a0a3aa"
    },

    loading: {
        startProgress: 0,
        label: "NightLoadingScreen",
        statuses: [
            { percent: 0,   text: "Starting NightOS..." },
            { percent: 12,  text: "Initializing NightOS Core Engine..." },
            { percent: 25,  text: "Initializing NightRadio & Tactical Comms..." },
            { percent: 40,  text: "Connecting NightPoliceHub & Roster..." },
            { percent: 55,  text: "Preloading NightMDT & NightMap..." },
            { percent: 70,  text: "Preparing NightHUD & Vitals..." },
            { percent: 85,  text: "Caching NightATM & NightPhone..." },
            { percent: 100, text: "NightOS Ready • Night Town RP" }
        ]
    },

    music: {
        volume: 35,
        autoplay: false,
        loop: true,
        tracks: [
            { name: "Late Nights", artist: "Night Beats", src: "./assets/music/late-nights.mp3" }
        ]
    },

    nav: [],

    panels: {
        rules: {
            type: "rules",
            title: "Night Town RP Rules",
            icon: "./assets/icons/nav-rules.svg",
            action: null,
            items: [
                { icon: "01", title: "Respect Everyone",    text: "Be kind and respectful to all players and staff." },
                { icon: "02", title: "No Exploiting",       text: "Exploits, cheats, or third-party advantage tools are prohibited." },
                { icon: "03", title: "Stay In Character",   text: "Keep roleplay immersion — no breaking character without reason." },
                { icon: "04", title: "Respect & Conduct",   text: "Toxicity, hate speech, and harassment will not be tolerated." },
                { icon: "05", title: "No Metagaming",       text: "Do not use out-of-character info to gain an in-game advantage." },
                { icon: "06", title: "Value Your Roleplay", text: "Roleplay with purpose and keep Night Town immersive." }
            ]
        },

        keybinds: {
            type: "keybinds",
            title: "NightOS Keybinds",
            icon: "./assets/icons/nav-keybinds.svg",
            defaultKey: "E",
            defaultAction: "Access NightATM",
            items: [
                { key: "E",   action: "Access NightATM" },
                { key: "P",   action: "Open NightPhone" },
                { key: "Tab", action: "Open NightInventory" }
            ],
            keyboard: [
                ["`", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "=", "Bksp"],
                ["Tab", "Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P", "[", "]", "\\"],
                ["Caps", "A", "S", "D", "F", "G", "H", "J", "K", "L", ";", "'", "Enter"],
                ["Shift", "Z", "X", "C", "V", "B", "N", "M", ",", ".", "/", "Shift"]
            ]
        },

        staff: {
            type: "staff",
            title: "Staff Team",
            icon: "./assets/icons/nav-staff.svg",
            action: null,
            groups: [
                { role: "Founder",       members: [{ name: "Owner",   title: "Project Founder",    initial: "O", avatarClass: "avatar-blue" }] },
                { role: "Administrator", members: [{ name: "Admin",   title: "Head Administrator", initial: "A", avatarClass: "avatar-gold" }] },
                { role: "Moderator",     members: [{ name: "Mod",     title: "Senior Moderator",   initial: "M", avatarClass: "avatar-slate" }] },
                { role: "Support Team",  members: [{ name: "Support", title: "Player Support",     initial: "S", avatarClass: "avatar-rose" }] }
            ]
        }
    },

    socials: {
        title: "Connect With Us",
        links: [
            { label: "Discord",   href: NightLinks.discord,   icon: "./assets/icons/discord.svg" },
            { label: "Instagram", href: NightLinks.instagram, icon: "./assets/icons/instagram.svg" },
            { label: "YouTube",   href: NightLinks.youtube,   icon: "./assets/icons/youtube.svg" },
            { label: "Website",   href: NightLinks.website,   icon: "./assets/icons/globe.svg" }
        ]
    }
};
