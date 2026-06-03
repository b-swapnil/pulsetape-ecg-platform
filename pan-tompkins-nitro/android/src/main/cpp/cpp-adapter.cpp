#include <jni.h>
#include "NitroPanTompkinsNitroOnLoad.hpp"

JNIEXPORT jint JNICALL JNI_OnLoad(JavaVM* vm, void*) {
  return margelo::nitro::pantompkinsnitro::initialize(vm);
}
