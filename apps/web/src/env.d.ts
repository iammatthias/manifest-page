declare namespace App {
  interface Locals {
    surface: import('./surfaces').Surface;
    path: string;
    url: URL;
    profile: import('./surfaces').HostProfile;
  }
}
