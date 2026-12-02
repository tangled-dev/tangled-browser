#ifndef CONTENT_BROWSER_MILLIX_MILLIX_BUNDLE_H_
#define CONTENT_BROWSER_MILLIX_MILLIX_BUNDLE_H_

#include <string>

#include "base/containers/flat_set.h"
#include "base/files/file_path.h"
#include "content/common/content_export.h"

namespace content {

// Which copy of the Tangled JS components (millix node, tangled-advertisement,
// tangled-bot, wallet UI, millix bar) this browser session runs: the one
// installed with the browser, or an in-app update that the millix node
// downloaded into ~/millix-tangled/update (millix_node_resources/tangled/
// updater.js). See CLAUDE.md "In-app updates".
struct CONTENT_EXPORT MillixBundle {
  MillixBundle();
  MillixBundle(const MillixBundle&);
  MillixBundle& operator=(const MillixBundle&);
  ~MillixBundle();

  bool is_update() const { return !update_dir.empty(); }

  // Working directory of the millix node; holds index.dist.js.
  base::FilePath node_dir;
  // Root of the active update (holds wallet_ui/ and millix_bar_ui/). Empty
  // when the installed bundle is used.
  base::FilePath update_dir;
  // Every file under update_dir/wallet_ui and update_dir/millix_bar_ui,
  // relative to update_dir with "/" separators (e.g. "wallet_ui/index.html").
  base::flat_set<std::string> update_files;
};

// The millix_node folder installed next to the browser executable.
CONTENT_EXPORT base::FilePath GetBundledMillixNodeDir();

// The bundle for this session. It is decided on the first call, which does
// blocking file IO and counts a launch of the update;
// BrowserMainLoop::CreateStartupTasks makes that call. Later calls return the
// same result, so the node and the WebUIs always use the same version.
CONTENT_EXPORT const MillixBundle& GetActiveMillixBundle();

}  // namespace content

#endif  // CONTENT_BROWSER_MILLIX_MILLIX_BUNDLE_H_
