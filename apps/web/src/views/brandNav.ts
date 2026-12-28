export type PrimaryTab = 'home' | 'play' | 'leaderboard' | 'history';

export interface BrandNavContext {
  viewingReplay: boolean;
  viewingProfile?: boolean;
  viewingSolo?: boolean;
  viewingDaily?: boolean;
  viewingSettings?: boolean;
  viewingDebugLab?: boolean;
  hasActiveMatch: boolean;
  hasEndedMatch: boolean;
  hasRoom: boolean;
  inQueue: boolean;
}

export type BrandNavDecision =
  | { action: 'noop' }
  | {
      action: 'return_to_lobby';
      closeReplay: boolean;
      closeProfile?: boolean;
      closeSolo?: boolean;
      closeDaily?: boolean;
      closeSettings?: boolean;
      closeDebugLab?: boolean;
      clearMatch: boolean;
      leaveRoom: boolean;
    }
  | { action: 'confirm_leave_queue' }
  | { action: 'confirm_leave_match' };

export function shouldToggleProfileOff(
  viewingProfile: boolean,
  requestedUsername?: string,
): boolean {
  return viewingProfile && !requestedUsername;
}

export function decideBrandNavigation(ctx: BrandNavContext): BrandNavDecision {
  if (ctx.hasActiveMatch) {
    return { action: 'confirm_leave_match' };
  }
  if (ctx.viewingReplay) {
    return {
      action: 'return_to_lobby',
      closeReplay: true,
      ...(ctx.viewingProfile ? { closeProfile: true } : {}),
      ...(ctx.viewingSolo ? { closeSolo: true } : {}),
      ...(ctx.viewingDaily ? { closeDaily: true } : {}),
      ...(ctx.viewingSettings ? { closeSettings: true } : {}),
      ...(ctx.viewingDebugLab ? { closeDebugLab: true } : {}),
      clearMatch: ctx.hasEndedMatch,
      leaveRoom: false,
    };
  }
  if (ctx.viewingProfile) {
    return {
      action: 'return_to_lobby',
      closeReplay: false,
      closeProfile: true,
      ...(ctx.viewingSolo ? { closeSolo: true } : {}),
      ...(ctx.viewingSettings ? { closeSettings: true } : {}),
      ...(ctx.viewingDebugLab ? { closeDebugLab: true } : {}),
      clearMatch: ctx.hasEndedMatch,
      leaveRoom: false,
    };
  }
  if (ctx.viewingSolo) {
    return {
      action: 'return_to_lobby',
      closeReplay: false,
      closeSolo: true,
      ...(ctx.viewingDaily ? { closeDaily: true } : {}),
      ...(ctx.viewingSettings ? { closeSettings: true } : {}),
      ...(ctx.viewingDebugLab ? { closeDebugLab: true } : {}),
      clearMatch: ctx.hasEndedMatch,
      leaveRoom: false,
    };
  }
  if (ctx.viewingDaily) {
    return {
      action: 'return_to_lobby',
      closeReplay: false,
      closeDaily: true,
      ...(ctx.viewingSettings ? { closeSettings: true } : {}),
      ...(ctx.viewingDebugLab ? { closeDebugLab: true } : {}),
      clearMatch: ctx.hasEndedMatch,
      leaveRoom: false,
    };
  }
  if (ctx.viewingSettings) {
    return {
      action: 'return_to_lobby',
      closeReplay: false,
      closeSettings: true,
      ...(ctx.viewingDebugLab ? { closeDebugLab: true } : {}),
      clearMatch: ctx.hasEndedMatch,
      leaveRoom: false,
    };
  }
  if (ctx.viewingDebugLab) {
    return {
      action: 'return_to_lobby',
      closeReplay: false,
      closeDebugLab: true,
      clearMatch: ctx.hasEndedMatch,
      leaveRoom: false,
    };
  }
  if (ctx.hasEndedMatch) {
    return {
      action: 'return_to_lobby',
      closeReplay: false,
      clearMatch: true,
      leaveRoom: ctx.hasRoom,
    };
  }
  if (ctx.hasRoom) {
    return {
      action: 'return_to_lobby',
      closeReplay: false,
      clearMatch: false,
      leaveRoom: false,
    };
  }
  if (ctx.inQueue) {
    return { action: 'confirm_leave_queue' };
  }
  return { action: 'noop' };
}
