# The systems this flake evaluates for.
#
# Upstream ships to Flathub for x86_64 and aarch64, so those are the two the build
# claims to support. Anything else is untested rather than known to work.
{ ... }:
{
  systems = [
    "x86_64-linux"
    "aarch64-linux"
  ];
}
