import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';

export type AppLanguage = 'en' | 'bn';

const LANG_STORAGE_KEY = 'dn_app_language';

const TRANSLATIONS = {
  en: {
    taglineStart: 'Write a name. Seal their',
    taglineFate: 'fate',
    multiplayer: 'Rank Mode',
    quickMatch: 'Find Ranked Match',
    matching: 'Matching...',
    createRoom: 'Create Room',
    searchRoom: 'Search Room',
    settings: 'Settings',
    about: 'About',
    exit: 'Exit',
    language: 'Language',
    english: 'English',
    bangla: 'বাংলা',
    players: 'Players',
    online: 'Online',
    offline: 'Offline',
    invite: 'Invite',
    invited: 'Invited',
    createAndInvite: 'Create Room & Invite',
    noOnlinePlayers: 'No other players online right now.',
    noOfflinePlayers: 'No offline registered players yet.',
    inMenu: 'In Menu',
    inLobby: 'In Lobby',
    inGame: 'In Match',
    you: 'You',
    livePing: 'Live Ping',
    serverRegion: 'Server Region',
    connected: 'Connected',
    serverOffline: 'Offline',
    localServer: 'Local Server',
    enterPlayerName: 'Enter Player Name',
    yourPlayerName: 'Your Player Name',
    roomName: 'Room Name',
    passwordOptional: 'Password (Optional)',
    investigation: 'Investigation',
    voting: 'Voting',
    createEnterLobby: 'Create & Enter Lobby',
    join: 'Join',
    joinQuickMatch: 'Join Quick Match',
    filterRooms: 'Filter rooms...',
    noOpenRooms: 'No open rooms yet. Create one or tap Quick Match.',
    reconnect: 'Reconnect',
    full: 'Full',
    defaultPlayerName: 'Default Player Name',
    viewRoleDossier: 'View 10-Player Role Dossier',
    replayIntro: 'Replay Opening Intro',
    ownerLoginTitle: 'PRAPTA Account',
    ownerLoginDesc: 'This name is reserved for the owner. Enter your password to continue.',
    ownerPasswordPlaceholder: 'Enter owner password',
    verifyAndContinue: 'Verify & Continue',
    verifying: 'Verifying...',
    cancel: 'Cancel',
    roomInviteTitle: 'Room Invite',
    invitedYouTo: 'invited you to',
    dismiss: 'Dismiss',
    briefingRoom: 'Briefing Room',
    agents: 'Agents',
    rolesClassified: 'Roles Classified',
    beginInvestigation: 'Begin Investigation',
    waitingForPlayers: 'Waiting for Players',
    fillBots: 'Fill Empty Seats with Task Force Bots',
    waitingForHost: 'Waiting for the host to begin once',
    agentsAssemble: 'agents assemble.',
    briefingChat: 'Briefing Chat',
    closeDrawer: 'Close players list',
    openDrawer: 'Open online and offline players list',
    enterNameToInvite: 'Enter your name first to send invites.',
    inviteSentTo: 'Invite sent to',
    needRoomForInvite: 'Create a room first to invite players.',
  },
  bn: {
    taglineStart: 'নাম লিখো। তাদের ভাগ্য নির্ধারণ',
    taglineFate: 'করো',
    multiplayer: 'র‍্যাংক মোড',
    quickMatch: 'র‍্যাংক ম্যাচ খুঁজো',
    matching: 'ম্যাচ খোঁজা হচ্ছে...',
    createRoom: 'রুম তৈরি করো',
    searchRoom: 'রুম খোঁজো',
    settings: 'সেটিংস',
    about: 'সম্পর্কে',
    exit: 'বের হও',
    language: 'ভাষা',
    english: 'English',
    bangla: 'বাংলা',
    players: 'খেলোয়াড়',
    online: 'অনলাইন',
    offline: 'অফলাইন',
    invite: 'ইনভাইট',
    invited: 'পাঠানো হয়েছে',
    createAndInvite: 'রুম তৈরি ও ইনভাইট',
    noOnlinePlayers: 'এই মুহূর্তে অন্য কোনো খেলোয়াড় অনলাইনে নেই।',
    noOfflinePlayers: 'এখনো কোনো অফলাইন নিবন্ধিত খেলোয়াড় নেই।',
    inMenu: 'মেনুতে',
    inLobby: 'লবিতে',
    inGame: 'ম্যাচে',
    you: 'তুমি',
    livePing: 'লাইভ পিং',
    serverRegion: 'সার্ভার রিজিয়ন',
    connected: 'সংযুক্ত',
    serverOffline: 'অফলাইন',
    localServer: 'লোকাল সার্ভার',
    enterPlayerName: 'তোমার নাম লেখো',
    yourPlayerName: 'তোমার নাম',
    roomName: 'রুমের নাম',
    passwordOptional: 'পাসওয়ার্ড (ঐচ্ছিক)',
    investigation: 'তদন্ত',
    voting: 'ভোটিং',
    createEnterLobby: 'রুম তৈরি করে লবিতে যাও',
    join: 'যোগ দাও',
    joinQuickMatch: 'কুইক ম্যাচে যোগ দাও',
    filterRooms: 'রুম ফিল্টার করো...',
    noOpenRooms: 'কোনো খোলা রুম নেই। নতুন রুম তৈরি করো বা কুইক ম্যাচ চাপো।',
    reconnect: 'পুনরায় যোগ দাও',
    full: 'পূর্ণ',
    defaultPlayerName: 'ডিফল্ট খেলোয়াড়ের নাম',
    viewRoleDossier: '১০ জন চরিত্রের ভূমিকা দেখো',
    replayIntro: 'ইন্ট্রো আবার চালাও',
    ownerLoginTitle: 'PRAPTA অ্যাকাউন্ট',
    ownerLoginDesc: 'এই নামটি মালিকের জন্য সংরক্ষিত। চালিয়ে যেতে পাসওয়ার্ড দাও।',
    ownerPasswordPlaceholder: 'মালিকের পাসওয়ার্ড দাও',
    verifyAndContinue: 'যাচাই ও চালিয়ে যাও',
    verifying: 'যাচাই হচ্ছে...',
    cancel: 'বাতিল',
    roomInviteTitle: 'রুম ইনভাইট',
    invitedYouTo: 'তোমাকে ইনভাইট করেছে',
    dismiss: 'বাদ দাও',
    briefingRoom: 'ব্রিফিং রুম',
    agents: 'এজেন্ট',
    rolesClassified: 'রোল গোপন',
    beginInvestigation: 'তদন্ত শুরু করো',
    waitingForPlayers: 'খেলোয়াড়ের অপেক্ষায়',
    fillBots: 'খালি আসনে বট বসাও',
    waitingForHost: 'হোস্ট শুরু করার অপেক্ষায় — মোট',
    agentsAssemble: 'জন হলেই শুরু।',
    briefingChat: 'ব্রিফিং চ্যাট',
    closeDrawer: 'খেলোয়াড় তালিকা বন্ধ করো',
    openDrawer: 'অনলাইন ও অফলাইন খেলোয়াড় তালিকা খোলো',
    enterNameToInvite: 'ইনভাইট পাঠাতে আগে তোমার নাম দাও।',
    inviteSentTo: 'ইনভাইট পাঠানো হয়েছে:',
    needRoomForInvite: 'ইনভাইট পাঠাতে আগে একটি রুম তৈরি করো।',
  },
} as const;

export type TranslationDict = { [K in keyof typeof TRANSLATIONS.en]: string };

interface I18nContextValue {
  lang: AppLanguage;
  setLang: (next: AppLanguage) => void;
  t: TranslationDict;
}

const I18nContext = createContext<I18nContextValue>({
  lang: 'en',
  setLang: () => {},
  t: TRANSLATIONS.en,
});

function readStoredLang(): AppLanguage {
  try {
    const raw = window.localStorage.getItem(LANG_STORAGE_KEY);
    return raw === 'bn' ? 'bn' : 'en';
  } catch {
    return 'en';
  }
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(() => readStoredLang());

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  return (
    <I18nContext.Provider value={{ lang, setLang, t: TRANSLATIONS[lang] }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
