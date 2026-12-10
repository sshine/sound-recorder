# A single-file release for machines without Nix.
#
# Vocalis is GJS and GTK, so a static binary is not possible. The AppImage keeps
# the dynamic links and carries the whole runtime closure: GJS, GTK, libadwaita,
# GStreamer, the GIO modules, the GSettings schemas and the gdk-pixbuf loaders.
# nix-appimage mounts the squashfs with user namespaces and makes the closure
# visible at /nix/store, so the wrapper's absolute paths still resolve.
{ inputs, ... }:
{
  perSystem =
    {
      config,
      lib,
      pkgs,
      system,
      ...
    }:
    let
      vocalis = config.packages.vocalis;
      version = vocalis.version;

      # nix-appimage finds the .desktop file beside the entrypoint and uses it for
      # the AppImage metadata. Keep the upstream file and name.
      entrypoint = pkgs.runCommand "vocalis-appimage-entrypoint-${version}" { } ''
        mkdir -p $out/bin $out/share/applications
        ln -s ${lib.getExe vocalis} $out/bin/vocalis
        install -Dm644 ${vocalis}/share/applications/app.drey.Vocalis.desktop \
          $out/share/applications/app.drey.Vocalis.desktop
      '';

      appimage = inputs.nix-appimage.lib.${system}.mkAppImage {
        pname = "vocalis";
        name = "vocalis-${version}.AppImage";
        program = "${entrypoint}/bin/vocalis";

        # The AppImage is a release artifact; xz is worth the slower build and
        # mount for the smaller download.
        squashfsArgs = [
          "-comp"
          "xz"
          "-Xbcj"
          "x86"
          "-Xdict-size"
          "100%"
        ];
      };
    in
    {
      packages.vocalis-appimage = appimage;
    };
}
