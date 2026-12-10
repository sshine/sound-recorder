# Native tools and libraries the Meson build asks for, in one place.
#
# Underscore-prefixed so import-tree skips it: it is a plain function, not a
# flake-parts module. The package build and the dev shell import it, so they cannot
# disagree about which GTK, GJS or GStreamer the app is built against.
#
# The list is derived from meson.build, not from the Flatpak manifest: every
# `dependency()` and `find_program()` there has an entry here, plus the tools the
# `gnome.post_install()` step runs by name.
{ pkgs }:
let
  gst = pkgs.gst_all_1;
in
{
  nativeBuildInputs = with pkgs; [
    meson
    ninja
    pkg-config
    gettext # the i18n meson module: msgfmt, msgmerge, xgettext
    gobject-introspection # g-ir-scanner, for the gjs-1.0 dependency
    glib # glib-compile-resources and glib-compile-schemas, run from meson
    desktop-file-utils # desktop-file-validate, and update-desktop-database post-install
    appstream-glib # appstream-util, the optional metainfo test
    wrapGAppsHook4 # GI_TYPELIB_PATH, GSETTINGS_SCHEMA_DIR, GST_PLUGIN_SYSTEM_PATH_1_0

    # Upstream's package.json pins TypeScript 5, and its tsconfig uses `baseUrl` and
    # `moduleResolution: node`, both of which TypeScript 7 removed. nixpkgs defaults
    # to 7, so ask for 5 by name.
    typescript_5
  ];

  buildInputs = with pkgs; [
    gjs # gjs-1.0.pc and the interpreter the launcher's shebang points at
    glib
    gtk4
    libadwaita
    gdk-pixbuf
    libsoup_3 # Soup 3 for the transcriber HTTP client
  ]
  ++ (with gst; [
    gstreamer
    gst-plugins-base # gstreamer-pbutils-1.0, and wav/ogg muxing
    gst-plugins-good # pulseaudio, audioconvert, the default sinks and sources
    gst-plugins-bad # gstreamer-player-1.0, GstPlay for playback
  ]);
}
