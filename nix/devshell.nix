# The development shell.
#
# `nix develop` gives you exactly the tools `meson` and `find_program` look for, so
# the upstream commands work unchanged:
#
#   meson setup build
#   meson compile -C build
#   meson test -C build
#   npm run typecheck
#
# The shell also sets PKG_CONFIG_PATH through the setup hooks of the packages in
# buildInputs, which is what makes `pkg-config --modversion gtk4` work from here.
{ ... }:
{
  perSystem =
    { pkgs, ... }:
    let
      deps = import ./_deps.nix { inherit pkgs; };
    in
    {
      devShells.default = pkgs.mkShell {
        nativeBuildInputs = deps.nativeBuildInputs;
        buildInputs = deps.buildInputs;

        packages = with pkgs; [
          nodejs # npm install, npx eslint
          jq # reading meson introspection output by hand
          just # the release recipes
        ];

        # `npm run typecheck` runs `tsc --strict` from package.json, which is the
        # same compiler the Meson target uses. Keep the two on the same version.
        shellHook = ''
          echo "vocalis devshell: meson setup build && meson compile -C build"
          if [ ! -e gi-types/index.d.ts ]; then
            echo "gi-types is not checked out; run: git submodule update --init" >&2
          fi
        '';
      };
    };
}
