import { Hud } from './hud/Hud';
import { FeatureToasts } from './features/progress/FeatureToasts';
import { PhotoMode } from './features/photo/PhotoMode';
import { Phone } from './features/phone/Phone';
import { PlaceInvite } from './features/places/PlaceInvite';
import { ShopPanel } from './features/places/ShopPanel';
import { FollowAd } from './features/followAd/FollowAd';
import { DominoTable } from './features/dominoes/DominoTable';
import { FeaturePanelHost } from './features/FeatureUi';
import { usePhoneKeys } from './features/phone/usePhoneKeys';
import { usePhotoKeys } from './features/photo/usePhotoKeys';
import { useFeatureStore } from './features/useFeatureStore';
import { WorldMap } from './map/WorldMap';
import { useMapKeys } from './map/useMapKeys';
import { FrontDoor } from './onboarding/FrontDoor';
import { GraphicsPrompt } from './screens/GraphicsPrompt';
import { ErrorScreen } from './screens/Loading';
import { SettingsPanel } from './screens/SettingsPanel';
import { TravelOverlay } from './screens/TravelOverlay';
import { useGameStore } from './hooks/useGameStore';

export function App() {
  const phase = useGameStore((s) => s.phase);
  const mapOpen = useGameStore((s) => s.mapOpen);
  const settingsOpen = useGameStore((s) => s.settingsOpen);
  const session = useGameStore((s) => s.session);
  const photoMode = useFeatureStore((s) => s.photoMode);
  const phoneOpen = useFeatureStore((s) => s.phoneOpen);
  const dominoesOpen = useFeatureStore((s) => s.dominoesOpen);
  const shopOpen = useFeatureStore((s) => s.shopOpen);
  const panel = useFeatureStore((s) => s.panel);
  useMapKeys();
  usePhotoKeys();
  usePhoneKeys();
  const playing = phase === 'ready' && session === 'playing';
  return (
    <>
      {playing && !photoMode && !shopOpen && <Hud />}
      {playing && <FeatureToasts hidden={photoMode} />}
      {playing && photoMode && <PhotoMode />}
      {playing && phoneOpen && <Phone />}
      {playing && !photoMode && !dominoesOpen && !shopOpen && !panel && <PlaceInvite />}
      {playing && !photoMode && <FeaturePanelHost />}
      {playing && shopOpen && <ShopPanel kind={shopOpen} />}
      {playing && dominoesOpen && <DominoTable />}
      {playing && !photoMode && mapOpen && <WorldMap />}
      {playing && !settingsOpen && <GraphicsPrompt />}
      {playing && <FollowAd />}
      {phase === 'ready' && <TravelOverlay />}
      <FrontDoor />
      {((playing && settingsOpen) || (phase === 'ready' && session === 'title' && settingsOpen)) && <SettingsPanel />}
      <ErrorScreen />
    </>
  );
}
