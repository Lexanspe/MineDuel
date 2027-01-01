export type PrimaryTab = 'home' | 'play' | 'leaderboard' | 'history';

export type ActiveViewKind =
  | 'lobby'
  | 'room'
  | 'tournament'
  | 'match'
  | 'replay'
  | 'profile'
  | 'solo'
  | 'daily'
  | 'settings'
  | 'debug_lab';

export interface MobilePlayCtaContext {
  readonly activeView: ActiveViewKind;
  readonly activeTab: PrimaryTab;
  readonly inGameplay: boolean;
  readonly isQueued: boolean;
}

export function isPlaySubMenuView(activeView: ActiveViewKind, inGameplay: boolean): boolean {
  if (inGameplay) return false;
  return activeView === 'solo' || activeView === 'room';
}

export function shouldShowMobilePlayCta(ctx: MobilePlayCtaContext): boolean {
  if (
    ctx.inGameplay ||
    ctx.activeView === 'match' ||
    ctx.activeView === 'replay' ||
    ctx.activeView === 'debug_lab' ||
    ctx.activeView === 'room' ||
    ctx.activeView === 'tournament'
  ) {
    return false;
  }
  if (ctx.isQueued) {
    return true;
  }
  if (isPlaySubMenuView(ctx.activeView, ctx.inGameplay)) {
    return false;
  }
  return !(ctx.activeView === 'lobby' && ctx.activeTab === 'play');
}

export interface BrandNavContext {
  viewingReplay: boolean;
  viewingProfile?: boolean;
  viewingSolo?: boolean;
  viewingDaily?: boolean;
  viewingTournament?: boolean;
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
      closeTournament?: boolean;
      closeSettings?: boolean;
      closeDebugLab?: boolean;
      clearMatch: boolean;
      leaveRoom: boolean;
    }
  | { action: 'confirm_leave_queue' }
  | { action: 'confirm_leave_match' };

export function shouldToggleProfileOff(
  _viewingProfile: boolean,
  _requestedUsername?: string,
): boolean {
  return false;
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
      ...(ctx.viewingTournament ? { closeTournament: true } : {}),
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
      ...(ctx.viewingTournament ? { closeTournament: true } : {}),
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
      ...(ctx.viewingTournament ? { closeTournament: true } : {}),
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
      ...(ctx.viewingTournament ? { closeTournament: true } : {}),
      ...(ctx.viewingSettings ? { closeSettings: true } : {}),
      ...(ctx.viewingDebugLab ? { closeDebugLab: true } : {}),
      clearMatch: ctx.hasEndedMatch,
      leaveRoom: false,
    };
  }
  if (ctx.viewingTournament) {
    return {
      action: 'return_to_lobby',
      closeReplay: false,
      closeTournament: true,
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
  return { action: 'noop' };
}
