#include "content/browser/millix/millix_bundle.h"

#include <optional>
#include <string_view>
#include <utility>
#include <vector>

#include "base/files/file_enumerator.h"
#include "base/files/file_util.h"
#include "base/files/important_file_writer.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/path_service.h"
#include "base/strings/string_util.h"
#include "base/values.h"
#include "base/version.h"
#include "build/build_config.h"

namespace content {

namespace {

// ~/millix-tangled/update. Must match UPDATE_ROOT in
// millix_node_resources/tangled/updater.js.
constexpr char kMillixDataDir[] = "millix-tangled";
constexpr char kMillixUpdateDir[] = "update";
constexpr char kCurrentFile[] = "current.json";
constexpr char kVersionsDir[] = "versions";
// Written by setup_tangled.sh into the installed millix_node folder.
constexpr char kBundleInfoFile[] = "tangled_bundle.json";
constexpr char kTangledVersionSuffix[] = "-tangled";

// Launches of an update that never reached a healthy start (the node resets
// "attempts" once its API server listens) before it is marked failed.
constexpr int kMaxLaunchAttempts = 3;

constexpr const char* kUpdateUiDirs[] = {"wallet_ui", "millix_bar_ui"};
// Must match REQUIRED_FILES in updater.js.
constexpr const char* kRequiredFiles[] = {
    "millix_node/index.dist.js", "wallet_ui/index.html",
    "millix_bar_ui/millix_bar.html"};

std::optional<base::DictValue> ReadJsonDict(const base::FilePath& path) {
  std::string contents;
  if (!base::ReadFileToStringWithMaxSize(path, &contents, 64 * 1024)) {
    return std::nullopt;
  }
  std::optional<base::Value> value =
      base::JSONReader::Read(contents, base::JSON_PARSE_RFC);
  if (!value || !value->is_dict()) {
    return std::nullopt;
  }
  return std::move(*value).TakeDict();
}

bool WriteJsonDict(const base::FilePath& path, const base::DictValue& dict) {
  std::optional<std::string> json =
      base::WriteJsonWithOptions(dict, base::JSONWriter::OPTIONS_PRETTY_PRINT);
  return json && base::ImportantFileWriter::WriteFileAtomically(path, *json);
}

// "1.26.1.0-tangled" and "1.26.1.0" both give 1.26.1.0.
base::Version ParseVersion(const std::string* version) {
  if (!version) {
    return base::Version();
  }
  std::string_view value = *version;
  if (base::EndsWith(value, kTangledVersionSuffix)) {
    value.remove_suffix(std::string_view(kTangledVersionSuffix).size());
  }
  return base::Version(value);
}

std::vector<std::string> ListUpdateUiFiles(const base::FilePath& update_dir) {
  std::vector<std::string> files;
  for (const char* ui_dir : kUpdateUiDirs) {
    base::FileEnumerator enumerator(update_dir.AppendASCII(ui_dir),
                                    /*recursive=*/true,
                                    base::FileEnumerator::FILES);
    for (base::FilePath file = enumerator.Next(); !file.empty();
         file = enumerator.Next()) {
      base::FilePath relative;
      if (update_dir.AppendRelativePath(file, &relative)) {
        files.push_back(relative.NormalizePathSeparatorsTo('/').AsUTF8Unsafe());
      }
    }
  }
  return files;
}

// Returns the update folder to use, or an empty path for the installed bundle.
// Updates the launch counter in current.json.
base::FilePath ResolveUpdateDir(const base::FilePath& bundled_node_dir) {
  std::optional<base::DictValue> bundle_info =
      ReadJsonDict(bundled_node_dir.AppendASCII(kBundleInfoFile));
  base::Version bundled_version =
      bundle_info ? ParseVersion(bundle_info->FindString("version"))
                  : base::Version();
  if (!bundled_version.IsValid()) {
    LOG(WARNING) << "millix bundle: no valid " << kBundleInfoFile
                 << ", in-app updates are ignored";
    return base::FilePath();
  }

  base::FilePath home;
  if (!base::PathService::Get(base::DIR_HOME, &home)) {
    return base::FilePath();
  }
  base::FilePath update_root =
      home.AppendASCII(kMillixDataDir).AppendASCII(kMillixUpdateDir);
  base::FilePath current_path = update_root.AppendASCII(kCurrentFile);
  std::optional<base::DictValue> current = ReadJsonDict(current_path);
  if (!current) {
    return base::FilePath();
  }

  const std::string* version_string = current->FindString("version");
  const std::string* relative_path = current->FindString("path");
  base::Version version = ParseVersion(version_string);
  base::Version min_browser_version =
      ParseVersion(current->FindString("min_browser_version"));

  // The version doubles as a folder name, so only accept its canonical form.
  if (!version.IsValid() || version.GetString() != *version_string ||
      !relative_path ||
      *relative_path != std::string(kVersionsDir) + "/" + *version_string) {
    LOG(WARNING) << "millix bundle: ignoring invalid " << current_path;
    return base::FilePath();
  }
  if (current->FindBool("failed").value_or(false)) {
    return base::FilePath();
  }
  if (version.CompareTo(bundled_version) <= 0) {
    VLOG(1) << "millix bundle: installed " << bundled_version
            << " is not older than update " << version;
    return base::FilePath();
  }
  if (min_browser_version.IsValid() &&
      min_browser_version.CompareTo(bundled_version) > 0) {
    LOG(WARNING) << "millix bundle: update " << version << " needs browser "
                 << min_browser_version << ", installed " << bundled_version;
    return base::FilePath();
  }

  base::FilePath update_dir =
      update_root.AppendASCII(kVersionsDir).AppendASCII(*version_string);
  for (const char* file : kRequiredFiles) {
    if (!base::PathExists(update_dir.Append(base::FilePath::FromASCII(file)))) {
      LOG(WARNING) << "millix bundle: update " << version << " is missing "
                   << file;
      return base::FilePath();
    }
  }

  int attempts = current->FindInt("attempts").value_or(0);
  if (attempts >= kMaxLaunchAttempts) {
    LOG(ERROR) << "millix bundle: update " << version << " did not start "
               << attempts << " times, using the installed " << bundled_version;
    current->Set("failed", true);
    WriteJsonDict(current_path, *current);
    return base::FilePath();
  }
  current->Set("attempts", attempts + 1);
  if (!WriteJsonDict(current_path, *current)) {
    // Without the counter a broken update could fail on every launch.
    LOG(ERROR) << "millix bundle: cannot write " << current_path;
    return base::FilePath();
  }

  LOG(INFO) << "millix bundle: running update " << version << " from "
            << update_dir;
  return update_dir;
}

MillixBundle ResolveMillixBundle() {
  MillixBundle bundle;
  base::FilePath bundled_node_dir = GetBundledMillixNodeDir();
  bundle.node_dir = bundled_node_dir;

  base::FilePath update_dir = ResolveUpdateDir(bundled_node_dir);
  if (!update_dir.empty()) {
    bundle.update_dir = update_dir;
    bundle.node_dir = update_dir.AppendASCII("millix_node");
    bundle.update_files =
        base::flat_set<std::string>(ListUpdateUiFiles(update_dir));
  }
  return bundle;
}

}  // namespace

MillixBundle::MillixBundle() = default;
MillixBundle::MillixBundle(const MillixBundle&) = default;
MillixBundle& MillixBundle::operator=(const MillixBundle&) = default;
MillixBundle::~MillixBundle() = default;

base::FilePath GetBundledMillixNodeDir() {
  base::FilePath dir_exe;
  base::PathService::Get(base::DIR_EXE, &dir_exe);
#if BUILDFLAG(IS_MAC)
  // No "..": base::ReadFileToString* refuses paths that reference a parent.
  return dir_exe.DirName().AppendASCII("Resources").AppendASCII("millix_node");
#else
  return dir_exe.AppendASCII("millix_node");
#endif
}

const MillixBundle& GetActiveMillixBundle() {
  static const base::NoDestructor<MillixBundle> bundle(ResolveMillixBundle());
  return *bundle;
}

}  // namespace content
