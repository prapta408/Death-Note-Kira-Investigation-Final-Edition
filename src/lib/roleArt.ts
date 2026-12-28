import { ROLE_DEFINITIONS, type RoleId } from '../../shared/protocol.ts';

/**
 * Custom user-provided Death Note portrait artwork map for all 10 canonical roles.
 */
export const ROLE_PORTRAITS: Record<RoleId, string> = {
  LIGHT_YAGAMI: '/assets/aistudio/Messenger_creation_373D37B2-131E-455A-9D39-87AA928FC97A_8c5d0401.jpeg',
  MISA_AMANE: '/assets/aistudio/Messenger_creation_997A7912-5C5B-43E5-8D19-4DE03B184755_67edd24b.jpeg',
  FAKE_KIRA: '/assets/aistudio/Messenger_creation_EA0EDD15-D991-4FA8-BD9D-A9DFAC4658FD_42006f1b.png',
  L: '/assets/aistudio/Messenger_creation_A66BB842-8897-4597-8EEE-28EC2B8262E0_4e4ebd8e.png',
  WATARI: '/assets/aistudio/Messenger_creation_EC47E5DD-69BB-430F-9D4F-160F925A6DAD_c41c93aa.png',
  SOICHIRO_YAGAMI: '/assets/aistudio/Messenger_creation_824A5FB8-C0B0-48A7-A105-E037C0E1E76B_d809192f.png',
  RAYE_PENBER: '/assets/aistudio/Messenger_creation_ECF18614-CF31-4745-B1B7-DE50A972675A_ad2df378.png',
  NAOMI_MISORA: '/assets/aistudio/Messenger_creation_96E0B179-A59B-4D0A-9E05-06A2C28EFD2B_7abf877a.png',
  TOUTA_MATSUDA: '/assets/aistudio/Messenger_creation_F2ECC818-693C-43F8-86B4-7B522F56471F_1e94c5f7.jpeg',
  LIND_L_TAILOR: '/assets/aistudio/Messenger_creation_F46D98C4-5C3A-43F5-9EBA-B8305BE2B878_5408d801.png',
};

import ryukRefereeArt from '../assets/images/ryuk_referee_about_1798229025067.jpg';

export const RYUK_REFEREE_ART = ryukRefereeArt;

export function getRolePortrait(roleId: RoleId | null | undefined): string | null {
  if (!roleId) return null;
  return ROLE_PORTRAITS[roleId] ?? null;
}

/** Resolve a portrait URL from a confirmed clue's roleLabel (e.g. "Soichiro Yagami", "Fake Kira"). */
export function getRoleIdFromLabel(label: string | undefined): RoleId | null {
  if (!label) return null;
  const normalized = label.trim().toLowerCase();
  for (const [id, def] of Object.entries(ROLE_DEFINITIONS) as Array<[RoleId, (typeof ROLE_DEFINITIONS)[RoleId]]>) {
    if (def.displayName.toLowerCase() === normalized) {
      return id;
    }
  }
  return null;
}

export function getPortraitFromLabel(label: string | undefined): string | null {
  const roleId = getRoleIdFromLabel(label);
  return roleId ? ROLE_PORTRAITS[roleId] : null;
}
