{
  description = "A simple, modern sound recorder for GNOME";

  inputs = {
    nixpkgs.url = "https://nixos.org/channels/nixpkgs-unstable/nixexprs.tar.xz";

    flake-parts.url = "github:hercules-ci/flake-parts";
    flake-parts.inputs.nixpkgs-lib.follows = "nixpkgs";

    import-tree.url = "github:vic/import-tree";

    # gi-types is a git submodule upstream, and a flake's own source tree does not
    # carry submodules. Pin the same commit as an input so `nix build` type-checks
    # from a clean checkout, without `git submodule update --init` first. Bumping the
    # submodule means bumping this rev too; see FORK.md.
    gi-types = {
      url = "git+https://gitlab.gnome.org/BrainBlasted/gi-typescript-definitions.git?rev=689f364e13cd52e7f603c6eb464f553b98d6393f";
      flake = false;
    };
  };

  outputs =
    { flake-parts, import-tree, ... }@inputs:
    flake-parts.lib.mkFlake { inherit inputs; } (import-tree ./nix);
}
