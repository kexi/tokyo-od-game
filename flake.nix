{
  description = "TOKYO OPEN DRIVE — WebGPU and native Metal driving game on Tokyo open data";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    treefmt-nix = {
      url = "github:numtide/treefmt-nix";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    { nixpkgs, treefmt-nix, ... }:
    let
      systems = [
        "aarch64-darwin"
        "x86_64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      treefmt = forAll (
        pkgs:
        treefmt-nix.lib.evalModule pkgs {
          projectRootFile = "flake.nix";
          programs.nixfmt.enable = true;
          programs.oxfmt.enable = true;
          programs.just.enable = true;
          programs.shellcheck.enable = true;
          programs.ruff-format.enable = true;
          programs.clang-format.enable = true;
          settings.global.excludes = [
            "public/data/**"
            "pnpm-lock.yaml"
          ];
        }
      );
    in
    {
      # `nix fmt` formats every language in the repo (C++ / nix / TS / CSS / justfile / shell).
      formatter = forAll (pkgs: treefmt.${pkgs.system}.config.build.wrapper);
      checks = forAll (pkgs: {
        formatting = treefmt.${pkgs.system}.config.build.check ./.;
      });
      devShells = forAll (
        pkgs:
        {
          default = pkgs.mkShell {
            packages =
              with pkgs;
              [
                clang-tools
                nodejs_24
                pnpm
                just
                lefthook
                gitleaks
                pinact
                actionlint
                shellcheck
                ruff
                # Vitest invokes the bridge dimensions script directly. Without
                # Python here, the macOS SDK proxy can wait indefinitely for xcrun.
                python3
                # The Python generators (scripts/textures/*.py, PEP 723) run through uv; the knowledge
                # lint reads the frontmatter with yq (it skips the tag check without it); the teaser
                # (`just make-teaser`) cuts its frames and soundtrack together with ffmpeg.
                uv
                yq-go
                ffmpeg
              ]
              ++ lib.optionals stdenv.hostPlatform.isDarwin [
                cmake
                ninja
              ];
            shellHook = ''
              lefthook install >/dev/null 2>&1 || true
            '';
          };
        }
        // pkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isDarwin {
          # Keep the Xcode toolchain in charge of the SDK, system frameworks and code signing.
          mac = pkgs.mkShellNoCC {
            packages = with pkgs; [
              clang-tools
              cmake
              ninja
              just
              # The app carries the web game's road computation, bundled from TypeScript (just build-web-roads).
              nodejs_24
              pnpm
            ];
          };
        }
        # Blender (~1.6 GB) only regenerates public/models/*.glb (`just make-car-model`), so it lives in its
        # own shell instead of the default one that CI and every contributor enter. nixpkgs no longer
        # evaluates x86_64-darwin packages, hence the guard.
        // pkgs.lib.optionalAttrs (pkgs.stdenv.hostPlatform.system != "x86_64-darwin") {
          blender = pkgs.mkShell { packages = [ pkgs.blender ]; };
        }
      );
    };
}
