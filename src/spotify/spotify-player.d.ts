declare namespace Spotify {
  interface PlayerInit {
    name: string;
    getOAuthToken: (cb: (token: string) => void) => void;
    volume?: number;
  }

  interface WebPlaybackTrack {
    uri: string;
    id: string;
    name: string;
    artists: { name: string; uri: string }[];
    album: {
      name: string;
      uri: string;
      images: { url: string; width: number; height: number }[];
    };
    duration_ms: number;
  }

  interface WebPlaybackState {
    paused: boolean;
    position: number;
    duration: number;
    track_window: {
      current_track: WebPlaybackTrack;
    };
  }

  interface WebPlaybackError {
    message: string;
  }

  interface PlayerDevice {
    device_id: string;
  }

  class Player {
    constructor(options: PlayerInit);
    connect(): Promise<boolean>;
    disconnect(): void;
    addListener(event: "ready", cb: (data: PlayerDevice) => void): void;
    addListener(event: "not_ready", cb: (data: PlayerDevice) => void): void;
    addListener(event: "player_state_changed", cb: (state: WebPlaybackState | null) => void): void;
    addListener(event: "initialization_error", cb: (error: WebPlaybackError) => void): void;
    addListener(event: "authentication_error", cb: (error: WebPlaybackError) => void): void;
    addListener(event: "account_error", cb: (error: WebPlaybackError) => void): void;
    addListener(event: "playback_error", cb: (error: WebPlaybackError) => void): void;
    addListener(event: "autoplay_failed", cb: () => void): void;
    removeListener(event: string): void;
    activateElement(): Promise<void>;
    togglePlay(): Promise<void>;
    seek(positionMs: number): Promise<void>;
    getCurrentState(): Promise<WebPlaybackState | null>;
  }
}

interface Window {
  onSpotifyWebPlaybackSDKReady: () => void;
  Spotify: {
    Player: typeof Spotify.Player;
  };
}
