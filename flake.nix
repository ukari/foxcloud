{
  description = "Development shell for foxcloud";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-parts = {
      url = "github:hercules-ci/flake-parts";
      inputs.nixpkgs-lib.follows = "nixpkgs";
    };
  };

  outputs =
    inputs@{ flake-parts, ... }:
    flake-parts.lib.mkFlake { inherit inputs; } {
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];

      perSystem =
        { pkgs, ... }:
        {
          devShells.default =
            with pkgs;
            mkShell {
              packages = [
                nodejs_24
                nil
                nixd
                nixfmt
                typescript
                typescript-language-server
                envsubst
              ];

              shellHook = ''
                if [ ! -d node_modules ]; then
                  echo "==> Installing npm dependencies with 'npm ci'..."
                  npm ci
                fi

                echo ""
                echo "  foxcloud dev shell — available commands:"
                echo "    npm run dev      # wrangler dev, local Worker server"
                echo "    npm run check    # tsc + eslint"
                echo "    npm run build    # rolldown -> dist/worker.js"
                echo "    npm run deploy   # wrangler deploy"
                echo "    npm test         # run architecture tests"
                echo ""
              '';
            };
        };
    };
}
