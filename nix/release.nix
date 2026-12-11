# The published AppImage, for hosts that already have one.
#
# `vocalis` builds from source and drags a Meson, GJS and GStreamer toolchain
# into the build closure, so a nixpkgs bump recompiles it. This package is a
# fetchurl of the AppImage that `nix/appimage.nix` publishes on a tag, so an
# upgrade copies the release artifact instead of building it.
#
# `appimageTools.wrapType2` does not work for this AppImage, even though it is
# the usual wrapper. nix-appimage's AppRun merges the bundled store into
# /nix/store with `mount -t overlay lowerdir=<appdir>/nix/store:/nix/store` and
# then chroots. An AppDir extracted into the store is inside one of those lower
# layers, and the kernel rejects a lower layer nested in another lower layer
# with ELOOP, so AppRun falls back to a bind mount that does not contain the
# absolute path it then readlinks. The result builds, but exits 127 at startup.
#
# So run the AppImage the way nixpkgs' appimage-run does: appimage-exec.sh
# unpacks it once into the user's cache, which is outside the store, and runs
# AppRun from there. The desktop entry and icons are still taken from the
# release artifact, extracted at build time.
#
# The desktop entry and icons are copied out, so the extracted tree is a build
# input only and does not enter the runtime closure.
{ ... }:
{
  perSystem =
    {
      pkgs,
      lib,
      system,
      ...
    }:
    lib.optionalAttrs (system == "x86_64-linux") {
      packages.vocalis-bin =
        let
          pname = "vocalis";
          version = "0.1.1";

          src = pkgs.fetchurl {
            url = "https://github.com/sshine/sound-recorder/releases/download/v${version}/vocalis-v${version}-x86_64.AppImage";
            hash = "sha256-dC9yOVlI30AnZBjezNMeqyIDzu/cHtNl9wCuM1kalms=";
          };
          # The unpack cache is keyed by the hash of the AppImage, in hex. Keep
          # it in step with the SRI hash above when the release moves.
          appimageHash = "742f72395948df40276418deccd31eab2203ceefdc1ed365f700ae33591a966b";

          appimage = pkgs.appimageTools.extract { inherit pname version src; };
          appimage-exec = "${pkgs.appimageTools.appimage-exec}/bin/appimage-exec.sh";

          # Unpack on first launch, then keep running AppRun from the cache.
          # `-w` skips the unpack check and its chatter, so stdout from the app
          # stays clean.
          launcher = pkgs.writeShellScript pname ''
            cache="''${XDG_CACHE_HOME:-$HOME/.cache}/appimage-run/${appimageHash}"

            if [ ! -d "$cache" ]; then
              mkdir -p "$(dirname "$cache")"
              ${appimage-exec} -x "$cache" ${src} >&2
            fi

            exec ${appimage-exec} -w "$cache" -- "$@"
          '';
        in
        pkgs.stdenv.mkDerivation {
          pname = "${pname}-bin";
          inherit version;

          dontUnpack = true;
          nativeBuildInputs = [ pkgs.desktop-file-utils ];

          installPhase = ''
            runHook preInstall

            install -Dm755 ${launcher} $out/bin/vocalis

            install -Dm644 ${appimage}/app.drey.Vocalis.desktop \
              $out/share/applications/app.drey.Vocalis.desktop
            # The release's entry names the AppImage's own binary; point it at
            # the wrapper that the app grid actually launches.
            sed -i "s|^Exec=.*|Exec=$out/bin/vocalis|" \
              $out/share/applications/app.drey.Vocalis.desktop
            desktop-file-validate $out/share/applications/app.drey.Vocalis.desktop

            # The AppImage has no icon at its root; the icons are in the app's
            # own store path inside the extracted tree. Match the name rather
            # than the hash, which changes with nixpkgs.
            app=$(find ${appimage}/nix/store -maxdepth 1 -type d \
              -name '*-vocalis-[0-9]*' -print -quit)
            install -Dm644 "$app/share/icons/hicolor/scalable/apps/app.drey.Vocalis.svg" \
              $out/share/icons/hicolor/scalable/apps/app.drey.Vocalis.svg
            install -Dm644 "$app/share/icons/hicolor/symbolic/apps/app.drey.Vocalis-symbolic.svg" \
              $out/share/icons/hicolor/symbolic/apps/app.drey.Vocalis-symbolic.svg

            runHook postInstall
          '';

          meta = {
            description = "A simple, modern sound recorder for GNOME (prebuilt)";
            homepage = "https://github.com/sshine/sound-recorder";
            license = lib.licenses.gpl2Plus;
            mainProgram = "vocalis";
            platforms = [ "x86_64-linux" ];
            sourceProvenance = [ lib.sourceTypes.binaryNativeCode ];
          };
        };
    };
}
