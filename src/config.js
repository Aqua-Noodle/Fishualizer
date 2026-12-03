// GitHub-Repository, aus dem die App ihre Updates holt (Releases).
// Wird gesetzt, sobald das Repository existiert.
export const REPO = {
  owner: 'Aqua-Noodle',
  name: 'Fishualizer',
};

export const BUILD_NUMBER = typeof __BUILD_NUMBER__ !== 'undefined' ? __BUILD_NUMBER__ : 0;
