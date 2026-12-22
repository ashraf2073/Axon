/** A stand-in for src/lib/location: the phone's location permission and position are set by each test. */
import { AppError } from '../src/lib/errors';
import { backend } from './fakeBackend';

export const locationModule = {
  locationAccess: async () => backend.location.access,
  openLocationSettings: () => {
    backend.location.settingsOpened += 1;
  },
  placeLabel: async () => backend.location.fix?.label ?? '',
  requestLocation: async () => {
    if (backend.location.access === 'blocked') {
      throw new AppError('Location is blocked for AXON. Open your phone settings, allow Location for AXON, then come back.');
    }
    if (!backend.location.fix) {
      throw new AppError('Could not get your position. Move near a window or outside, then try again.');
    }
    backend.location.access = 'granted';
    return { ...backend.location.fix };
  },
};
