// Aster Vision, © 2026 LoZazaMastro. GPL-3.0-or-later with the terms in in-game/NOTICE.md: keep this line.
// Vulkan games: the emulators Aster starts itself. Vulkan has a door made for this, the layer: Aster names this
// library in the environment of the one program it starts, and the Vulkan loader puts it between the program and the
// graphics driver. Nothing is injected, nothing is registered in Windows, and no other program ever sees it.
//
// The way through the loader follows Khronos' rules for layers. The order of a frame was studied on MangoHud
// (https://github.com/flightlessmango/MangoHud) and written anew: the copy goes on the queue the game presents with,
// after everything the game waits for, and the game's frame waits for it.
#include "in_game.h"
#include "vulkan_layer.h"
#include <string.h>

#define EXPORT __declspec(dllexport)
#define MOST_IMAGES 16
#define MOST_QUEUES 32
#define MOST_WAITS 16
/// The line of numbers. The notices are seen over an emulator already, through Aster's own window.
#define LINE 0

typedef struct Instance {
    struct Instance *next;
    void *key;
    VkInstance handle;
    PFN_vkGetInstanceProcAddr get;
    PFN_vkDestroyInstance destroy;
    PFN_vkGetPhysicalDeviceQueueFamilyProperties families;
    PFN_vkGetPhysicalDeviceMemoryProperties memory;
    PFN_vkGetPhysicalDeviceSurfaceCapabilitiesKHR surface;
} Instance;

typedef struct {
    VkImage image;
    VkCommandBuffer commands;
    VkFence fence;
    VkSemaphore done;
    VkBuffer buffer;
    VkDeviceMemory memory;
    void *mapped;
    LONG seq;
    int submitted;
} Frame;

typedef struct Chain {
    struct Chain *next;
    VkSwapchainKHR handle;
    VkSurfaceKHR surface;
    VkExtent2D size;
    int32_t format;
    int drawable;               // the frames may be copied onto, in a form this library knows
    VkCommandPool pool;
    uint32_t family;
    uint32_t count;
    uint32_t room;              // bytes each frame's buffer has
    Frame frames[MOST_IMAGES];
} Chain;

typedef struct Device {
    struct Device *next;
    void *key;
    VkDevice handle;
    VkPhysicalDevice card;
    Instance *instance;
    PFN_vkGetDeviceProcAddr get;
    PFN_vkSetDeviceLoaderData adopt;
    struct { VkQueue queue; uint32_t family; } queues[MOST_QUEUES];
    uint32_t queue_count;
    Chain *chains;
    PFN_vkDestroyDevice destroy;
    PFN_vkGetDeviceQueue queue;
    PFN_vkGetDeviceQueue2 queue2;
    PFN_vkCreateSwapchainKHR create_chain;
    PFN_vkDestroySwapchainKHR destroy_chain;
    PFN_vkGetSwapchainImagesKHR images;
    PFN_vkQueuePresentKHR present;
    PFN_vkQueueSubmit submit;
    PFN_vkCreateFence create_fence;
    PFN_vkDestroyFence destroy_fence;
    PFN_vkResetFences reset_fences;
    PFN_vkWaitForFences wait_fences;
    PFN_vkCreateSemaphore create_semaphore;
    PFN_vkDestroySemaphore destroy_semaphore;
    PFN_vkCreateBuffer create_buffer;
    PFN_vkDestroyBuffer destroy_buffer;
    PFN_vkGetBufferMemoryRequirements buffer_needs;
    PFN_vkAllocateMemory allocate;
    PFN_vkFreeMemory release;
    PFN_vkBindBufferMemory bind;
    PFN_vkMapMemory map;
    PFN_vkCreateCommandPool create_pool;
    PFN_vkDestroyCommandPool destroy_pool;
    PFN_vkAllocateCommandBuffers allocate_commands;
    PFN_vkBeginCommandBuffer begin;
    PFN_vkEndCommandBuffer end;
    PFN_vkCmdPipelineBarrier barrier;
    PFN_vkCmdCopyBufferToImage copy;
    int can_draw;
    int plain;                  // this driver makes no swapchain with the use added here
} Device;

static SRWLOCK lock = SRWLOCK_INIT;     // the lists below and the queues of a device
static Instance *instances;
static Device *devices;
static Block *block;
static Held held;
static SRWLOCK holding = SRWLOCK_INIT;  // the picture: two windows may present at once
static volatile VkSurfaceKHR game;      // the window that is the game: the first one given a swapchain

static void *zeroed(size_t size) { return HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, size); }
static void freed(void *memory) { if (memory) HeapFree(GetProcessHeap(), 0, memory); }
/// Every handle Vulkan dispatches on begins with the address of its table: one instance or device, one table.
static void *key_of(const void *handle) { return *(void *const *)handle; }

static Instance *instance_of(const void *handle) {
    void *key = key_of(handle);
    AcquireSRWLockShared(&lock);
    Instance *found = instances;
    while (found && found->key != key) found = found->next;
    ReleaseSRWLockShared(&lock);
    return found;
}

static Device *device_of(const void *handle) {
    void *key = key_of(handle);
    AcquireSRWLockShared(&lock);
    Device *found = devices;
    while (found && found->key != key) found = found->next;
    ReleaseSRWLockShared(&lock);
    return found;
}

static Chain *chain_of(Device *device, VkSwapchainKHR handle) {
    AcquireSRWLockShared(&lock);
    Chain *found = device->chains;
    while (found && found->handle != handle) found = found->next;
    ReleaseSRWLockShared(&lock);
    return found;
}

// ---- Drawing.

static int red_first(int32_t format) {
    return format == VK_FORMAT_R8G8B8A8_UNORM || format == VK_FORMAT_R8G8B8A8_SRGB || format == VK_FORMAT_A8B8G8R8_UNORM_PACK32 || format == VK_FORMAT_A8B8G8R8_SRGB_PACK32;
}
static int known_format(int32_t format) {
    return red_first(format) || format == VK_FORMAT_B8G8R8A8_UNORM || format == VK_FORMAT_B8G8R8A8_SRGB
        || format == VK_FORMAT_A2R10G10B10_UNORM_PACK32 || format == VK_FORMAT_A2B10G10R10_UNORM_PACK32;
}

static void write_pixels(uint32_t *to, const uint32_t *from, size_t count, int32_t format) {
    for (size_t i = 0; i < count; i++) {
        uint32_t red = from[i] >> 16 & 0xFF, green = from[i] >> 8 & 0xFF, blue = from[i] & 0xFF;
        if (format == VK_FORMAT_A2R10G10B10_UNORM_PACK32 || format == VK_FORMAT_A2B10G10R10_UNORM_PACK32) {
            red = red << 2 | red >> 6;
            green = green << 2 | green >> 6;
            blue = blue << 2 | blue >> 6;
            to[i] = 3u << 30 | green << 10 | (format == VK_FORMAT_A2R10G10B10_UNORM_PACK32 ? red << 20 | blue : blue << 20 | red);
        } else {
            to[i] = 0xFF000000u | green << 8 | (red_first(format) ? blue << 16 | red : red << 16 | blue);
        }
    }
}

static uint32_t family_of(Device *device, VkQueue queue) {
    uint32_t family = VK_QUEUE_FAMILY_IGNORED;
    AcquireSRWLockShared(&lock);
    for (uint32_t i = 0; i < device->queue_count; i++) if (device->queues[i].queue == queue) { family = device->queues[i].family; break; }
    ReleaseSRWLockShared(&lock);
    return family;
}

static int may_copy(Device *device, uint32_t family) {
    VkQueueFamilyProperties found[16];
    uint32_t count = 16;
    device->instance->families(device->card, &count, found);
    return family < count && family < 16 && (found[family].queueFlags & (VK_QUEUE_GRAPHICS_BIT | VK_QUEUE_COMPUTE_BIT));
}

static int make_buffer(Device *device, Frame *frame, uint32_t room) {
    VkBufferCreateInfo what = { VK_STRUCTURE_TYPE_BUFFER_CREATE_INFO };
    what.size = room;
    what.usage = VK_BUFFER_USAGE_TRANSFER_SRC_BIT;
    if (device->create_buffer(device->handle, &what, NULL, &frame->buffer) != VK_SUCCESS) { frame->buffer = 0; return 0; }
    VkMemoryRequirements needs;
    device->buffer_needs(device->handle, frame->buffer, &needs);
    VkPhysicalDeviceMemoryProperties memory;
    device->instance->memory(device->card, &memory);
    const VkFlags wanted = VK_MEMORY_PROPERTY_HOST_VISIBLE_BIT | VK_MEMORY_PROPERTY_HOST_COHERENT_BIT;
    uint32_t type = VK_MAX_MEMORY_TYPES;
    // The card's own memory is the game's: the PC's is taken first.
    for (int own = 0; own < 2 && type == VK_MAX_MEMORY_TYPES; own++)
        for (uint32_t i = 0; i < memory.memoryTypeCount && i < VK_MAX_MEMORY_TYPES; i++) {
            VkFlags flags = memory.memoryTypes[i].propertyFlags;
            if ((needs.memoryTypeBits & 1u << i) && (flags & wanted) == wanted && (own || !(flags & VK_MEMORY_PROPERTY_DEVICE_LOCAL_BIT))
                && !(flags & ~(VkFlags)0xF)) { type = i; break; }
        }
    if (type == VK_MAX_MEMORY_TYPES) return 0;
    VkMemoryAllocateInfo ask = { VK_STRUCTURE_TYPE_MEMORY_ALLOCATE_INFO, NULL, needs.size, type };
    if (device->allocate(device->handle, &ask, NULL, &frame->memory) != VK_SUCCESS) { frame->memory = 0; return 0; }
    return device->bind(device->handle, frame->buffer, frame->memory, 0) == VK_SUCCESS
        && device->map(device->handle, frame->memory, 0, needs.size, 0, &frame->mapped) == VK_SUCCESS && frame->mapped;
}

static int make_frame(Device *device, Chain *chain, Frame *frame) {
    VkCommandBufferAllocateInfo ask = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_ALLOCATE_INFO, NULL, chain->pool, 0, 1 };
    if (device->allocate_commands(device->handle, &ask, &frame->commands) != VK_SUCCESS) { frame->commands = NULL; return 0; }
    // A command buffer the program did not ask for has no table of the loader's yet.
    if (device->adopt) { if (device->adopt(device->handle, frame->commands) != VK_SUCCESS) return 0; }
    else *(void **)frame->commands = key_of(device->handle);
    VkFenceCreateInfo fence = { VK_STRUCTURE_TYPE_FENCE_CREATE_INFO };
    VkSemaphoreCreateInfo semaphore = { VK_STRUCTURE_TYPE_SEMAPHORE_CREATE_INFO };
    if (device->create_fence(device->handle, &fence, NULL, &frame->fence) != VK_SUCCESS) { frame->fence = 0; return 0; }
    if (device->create_semaphore(device->handle, &semaphore, NULL, &frame->done) != VK_SUCCESS) { frame->done = 0; return 0; }
    return make_buffer(device, frame, chain->room);
}

static int record(Device *device, Chain *chain, Frame *frame) {
    uint32_t x, y;
    if (!picture_place(&held, chain->size.width, chain->size.height, &x, &y)) return 0;
    write_pixels((uint32_t *)frame->mapped, (const uint32_t *)held.pixels, (size_t)held.width * held.height, chain->format);
    Span spans[ASTER_SPANS];
    VkBufferImageCopy regions[ASTER_SPANS];
    uint32_t count = picture_spans(&held, spans);
    ZeroMemory(regions, sizeof(regions[0]) * count);
    for (uint32_t i = 0; i < count; i++) {
        regions[i].bufferOffset = ((VkDeviceSize)spans[i].top * held.width + spans[i].left) * 4;
        regions[i].bufferRowLength = held.width;
        regions[i].imageSubresource.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
        regions[i].imageSubresource.layerCount = 1;
        regions[i].imageOffset.x = (int32_t)(x + spans[i].left);
        regions[i].imageOffset.y = (int32_t)(y + spans[i].top);
        regions[i].imageExtent.width = spans[i].right - spans[i].left;
        regions[i].imageExtent.height = spans[i].bottom - spans[i].top;
        regions[i].imageExtent.depth = 1;
    }
    VkCommandBufferBeginInfo begin = { VK_STRUCTURE_TYPE_COMMAND_BUFFER_BEGIN_INFO };
    if (device->begin(frame->commands, &begin) != VK_SUCCESS) return 0;
    VkImageMemoryBarrier turn = { VK_STRUCTURE_TYPE_IMAGE_MEMORY_BARRIER };
    turn.srcAccessMask = VK_ACCESS_MEMORY_WRITE_BIT;
    turn.dstAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
    turn.oldLayout = VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;
    turn.newLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
    turn.srcQueueFamilyIndex = turn.dstQueueFamilyIndex = VK_QUEUE_FAMILY_IGNORED;
    turn.image = frame->image;
    turn.subresourceRange.aspectMask = VK_IMAGE_ASPECT_COLOR_BIT;
    turn.subresourceRange.levelCount = turn.subresourceRange.layerCount = 1;
    device->barrier(frame->commands, VK_PIPELINE_STAGE_ALL_COMMANDS_BIT, VK_PIPELINE_STAGE_TRANSFER_BIT, 0, 0, NULL, 0, NULL, 1, &turn);
    device->copy(frame->commands, frame->buffer, frame->image, VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL, count, regions);
    turn.srcAccessMask = VK_ACCESS_TRANSFER_WRITE_BIT;
    turn.dstAccessMask = 0;
    turn.oldLayout = VK_IMAGE_LAYOUT_TRANSFER_DST_OPTIMAL;
    turn.newLayout = VK_IMAGE_LAYOUT_PRESENT_SRC_KHR;
    device->barrier(frame->commands, VK_PIPELINE_STAGE_TRANSFER_BIT, VK_PIPELINE_STAGE_BOTTOM_OF_PIPE_BIT, 0, 0, NULL, 0, NULL, 1, &turn);
    return device->end(frame->commands) == VK_SUCCESS;
}

/// Puts the picture on the frame about to be shown. The semaphore the frame must wait for, or none: nothing was done.
static VkSemaphore draw(Device *device, Chain *chain, VkQueue queue, const VkPresentInfoKHR *how) {
    uint32_t index = how->pImageIndices[0];
    if (!chain->drawable || index >= chain->count || how->waitSemaphoreCount > MOST_WAITS) return 0;
    uint32_t family = family_of(device, queue);
    if (family == VK_QUEUE_FAMILY_IGNORED) return 0;
    if (!chain->pool) {
        VkCommandPoolCreateInfo pool = { VK_STRUCTURE_TYPE_COMMAND_POOL_CREATE_INFO, NULL, VK_COMMAND_POOL_CREATE_RESET_COMMAND_BUFFER_BIT, family };
        chain->family = family;
        chain->room = block->pictures[LINE].room;
        if (!chain->room || chain->room > ASTER_LARGEST_WIDTH * ASTER_LARGEST_HEIGHT * 4 || !may_copy(device, family)
            || device->create_pool(device->handle, &pool, NULL, &chain->pool) != VK_SUCCESS) { chain->pool = 0; chain->drawable = 0; return 0; }
    }
    if (chain->family != family) return 0;
    Frame *frame = &chain->frames[index];
    if (!frame->mapped && !make_frame(device, chain, frame)) { chain->drawable = 0; return 0; }
    // An image can come back before the card is done with the last copy on it. That copy is already on its way: it is
    // waited for, or the line would blink. A card that does not answer holds the game a tenth of a second at most.
    if (frame->submitted && device->wait_fences(device->handle, 1, &frame->fence, 1, 100000000ull) != VK_SUCCESS) return 0;
    if (frame->seq != held.seq) {
        uint32_t x, y;
        // Too large for this window: this picture goes without, the next one may fit.
        if ((uint64_t)held.width * held.height * 4 > chain->room || !picture_place(&held, chain->size.width, chain->size.height, &x, &y)) return 0;
        frame->seq = 0;
        if (!record(device, chain, frame)) { chain->drawable = 0; return 0; }
        frame->seq = held.seq;
    }
    if (frame->submitted && device->reset_fences(device->handle, 1, &frame->fence) != VK_SUCCESS) { chain->drawable = 0; return 0; }
    frame->submitted = 0;
    VkFlags stages[MOST_WAITS];
    for (uint32_t i = 0; i < how->waitSemaphoreCount; i++) stages[i] = VK_PIPELINE_STAGE_ALL_COMMANDS_BIT;
    VkSubmitInfo work = { VK_STRUCTURE_TYPE_SUBMIT_INFO, NULL, how->waitSemaphoreCount, how->pWaitSemaphores, stages, 1, &frame->commands, 1, &frame->done };
    // Not taken: nothing was waited for either, and the frame goes to the screen as the game made it.
    if (device->submit(queue, 1, &work, frame->fence) != VK_SUCCESS) { chain->drawable = 0; return 0; }
    frame->submitted = 1;
    InterlockedExchange(&block->pictures[LINE].drawn, held.seq);
    return frame->done;
}

/// Whether the card is done with every copy onto these frames. One that does not answer keeps what it may still be using.
static int copies_over(Device *device, Chain *chain) {
    VkFence fences[MOST_IMAGES];
    uint32_t count = 0;
    for (uint32_t i = 0; i < chain->count; i++) if (chain->frames[i].submitted) fences[count++] = chain->frames[i].fence;
    return !count || device->wait_fences(device->handle, count, fences, 1, 200000000ull) == VK_SUCCESS;
}

static void drop_frames(Device *device, Chain *chain) {
    if (!chain->pool) return;
    for (uint32_t i = 0; i < chain->count; i++) {
        Frame *frame = &chain->frames[i];
        if (frame->fence) device->destroy_fence(device->handle, frame->fence, NULL);
        if (frame->done) device->destroy_semaphore(device->handle, frame->done, NULL);
        if (frame->buffer) device->destroy_buffer(device->handle, frame->buffer, NULL);
        if (frame->memory) device->release(device->handle, frame->memory, NULL);
    }
    device->destroy_pool(device->handle, chain->pool, NULL);
}

// ---- What the program calls.

static VkResult VKAPI hook_present(VkQueue queue, const VkPresentInfoKHR *how) {
    Device *device = device_of(queue);
    if (!device) return VK_ERROR_DEVICE_LOST;
    if (!how || how->swapchainCount != 1 || !block_alive(block)) return device->present(queue, how);
    Chain *chain = chain_of(device, how->pSwapchains[0]);
    if (!chain) return device->present(queue, how);
    // A second window (Cemu's GamePad, the other screen of a 3DS) is not drawn on, nor counted: frames would be twice as many.
    if (chain->surface != game) return device->present(queue, how);
    int64_t since = block_now();
    block_frame(block, chain->size.width, chain->size.height);
    block_state(block, STATE_FRAMES, chain->drawable ? REASON_NONE : REASON_FORMAT);
    if (!device->can_draw || !chain->drawable || !TryAcquireSRWLockExclusive(&holding)) return device->present(queue, how);
    int wanted = picture_take(block, LINE, &held);
    VkSemaphore done = wanted ? draw(device, chain, queue, how) : 0;
    ReleaseSRWLockExclusive(&holding);
    if (wanted) block_cost(block, since, wanted, done != 0);
    if (!done) return device->present(queue, how);
    VkPresentInfoKHR after = *how;
    after.waitSemaphoreCount = 1;
    after.pWaitSemaphores = &done;
    return device->present(queue, &after);
}

static VkResult VKAPI hook_create_chain(VkDevice handle, const VkSwapchainCreateInfoKHR *how, const void *allocator, VkSwapchainKHR *made) {
    Device *device = device_of(handle);
    if (!device) return VK_ERROR_DEVICE_LOST;
    VkSwapchainCreateInfoKHR wanted = *how;
    VkSurfaceCapabilitiesKHR surface;
    // Eden (Switch) asks to look at its frames in a second format too: they are still written in the first. Any other
    // flag is unknown.
    int drawable = device->can_draw && !(how->flags & ~(VkFlags)VK_SWAPCHAIN_CREATE_MUTABLE_FORMAT_BIT_KHR) && how->imageArrayLayers == 1 && how->presentMode <= VK_PRESENT_MODE_FIFO_RELAXED_KHR
        && how->imageColorSpace == VK_COLOR_SPACE_SRGB_NONLINEAR_KHR && known_format(how->imageFormat);
    if (device->plain && !(how->imageUsage & VK_IMAGE_USAGE_TRANSFER_DST_BIT)) drawable = 0;
    if (drawable && !(how->imageUsage & VK_IMAGE_USAGE_TRANSFER_DST_BIT)) {
        drawable = device->instance->surface && device->instance->surface(device->card, how->surface, &surface) == VK_SUCCESS
            && (surface.supportedUsageFlags & VK_IMAGE_USAGE_TRANSFER_DST_BIT);
        if (drawable) wanted.imageUsage |= VK_IMAGE_USAGE_TRANSFER_DST_BIT;
    }
    VkResult answer = device->create_chain(handle, &wanted, allocator, made);
    // Only without an old swapchain: the first attempt has retired it, and Vulkan does not take a retired one again.
    if (answer != VK_SUCCESS && wanted.imageUsage != how->imageUsage && !how->oldSwapchain) {
        drawable = 0;
        answer = device->create_chain(handle, how, allocator, made);
        if (answer == VK_SUCCESS) device->plain = 1;
    }
    if (answer != VK_SUCCESS) return answer;
    // Without the memory for this note the program goes on, and nothing is drawn.
    Chain *chain = (Chain *)zeroed(sizeof(Chain));
    if (!chain) return answer;
    chain->handle = *made;
    chain->surface = how->surface;
    chain->size = how->imageExtent;
    chain->format = how->imageFormat;
    VkImage images[MOST_IMAGES];
    uint32_t count = MOST_IMAGES;
    if (drawable && device->images(handle, *made, &count, images) == VK_SUCCESS) {
        chain->count = count;
        for (uint32_t i = 0; i < count; i++) chain->frames[i].image = images[i];
        chain->drawable = 1;
    }
    AcquireSRWLockExclusive(&lock);
    // The game's window stays the game's while it changes swapchain: Cemu and Azahar destroy the old one first, and
    // their second window may show a frame in between. Only a window with none left gives its place to a new one.
    int kept = 0;
    for (Device *each = devices; each; each = each->next)
        for (Chain *one = each->chains; one; one = one->next) kept |= one->surface == game;
    if (!kept) game = how->surface;
    chain->next = device->chains;
    device->chains = chain;
    ReleaseSRWLockExclusive(&lock);
    return answer;
}

static void VKAPI hook_destroy_chain(VkDevice handle, VkSwapchainKHR which, const void *allocator) {
    Device *device = device_of(handle);
    if (!device) return;
    Chain *gone = NULL;
    AcquireSRWLockExclusive(&lock);
    for (Chain **at = &device->chains; which && *at; at = &(*at)->next) if ((*at)->handle == which) { gone = *at; *at = gone->next; break; }
    ReleaseSRWLockExclusive(&lock);
    // Before it: the last copies write on the frames about to be freed, and the program does not know of them.
    int over = gone && copies_over(device, gone);
    device->destroy_chain(handle, which, allocator);
    // After it: what waited for our semaphores is over with the frames.
    if (gone) { if (over) drop_frames(device, gone); freed(gone); }
}

static void remember_queue(Device *device, VkQueue queue, uint32_t family) {
    if (!queue) return;
    AcquireSRWLockExclusive(&lock);
    uint32_t i = 0;
    while (i < device->queue_count && device->queues[i].queue != queue) i++;
    if (i == device->queue_count && i < MOST_QUEUES) { device->queues[i].queue = queue; device->queues[i].family = family; device->queue_count++; }
    ReleaseSRWLockExclusive(&lock);
}

static void VKAPI hook_queue(VkDevice handle, uint32_t family, uint32_t index, VkQueue *queue) {
    Device *device = device_of(handle);
    if (!device) return;
    device->queue(handle, family, index, queue);
    remember_queue(device, *queue, family);
}

static void VKAPI hook_queue2(VkDevice handle, const VkDeviceQueueInfo2 *which, VkQueue *queue) {
    Device *device = device_of(handle);
    if (!device) return;
    device->queue2(handle, which, queue);
    // A queue with a nature of its own (protected memory) is not one to draw on.
    if (!which->flags) remember_queue(device, *queue, which->queueFamilyIndex);
}

static PFN_vkVoidFunction VKAPI get_instance(VkInstance instance, const char *name);
static PFN_vkVoidFunction VKAPI get_device(VkDevice device, const char *name);

static VkResult VKAPI hook_create_instance(const VkBase *how, const void *allocator, VkInstance *made) {
    const VkBase *next = how->pNext;
    while (next && !(next->sType == VK_STRUCTURE_TYPE_LOADER_INSTANCE_CREATE_INFO && ((const VkLayerInstanceCreateInfo *)next)->function == VK_LAYER_LINK_INFO)) next = next->pNext;
    VkLayerInstanceCreateInfo *link = (VkLayerInstanceCreateInfo *)next;
    if (!link || !link->u.pLayerInfo) return VK_ERROR_INITIALIZATION_FAILED;
    PFN_vkGetInstanceProcAddr get = link->u.pLayerInfo->pfnNextGetInstanceProcAddr;
    PFN_vkCreateInstance create = (PFN_vkCreateInstance)get(NULL, "vkCreateInstance");
    if (!create) return VK_ERROR_INITIALIZATION_FAILED;
    Instance *instance = (Instance *)zeroed(sizeof(Instance));
    if (!instance) return VK_ERROR_OUT_OF_HOST_MEMORY;
    VkLayerInstanceLink *here = link->u.pLayerInfo;
    link->u.pLayerInfo = here->pNext;
    VkResult answer = create(how, allocator, made);
    // As it was found: OBS, above this library, asks a second time.
    if (answer != VK_SUCCESS) { link->u.pLayerInfo = here; freed(instance); return answer; }
    instance->key = key_of(*made);
    instance->handle = *made;
    instance->get = get;
    instance->destroy = (PFN_vkDestroyInstance)get(*made, "vkDestroyInstance");
    instance->families = (PFN_vkGetPhysicalDeviceQueueFamilyProperties)get(*made, "vkGetPhysicalDeviceQueueFamilyProperties");
    instance->memory = (PFN_vkGetPhysicalDeviceMemoryProperties)get(*made, "vkGetPhysicalDeviceMemoryProperties");
    instance->surface = (PFN_vkGetPhysicalDeviceSurfaceCapabilitiesKHR)get(*made, "vkGetPhysicalDeviceSurfaceCapabilitiesKHR");
    AcquireSRWLockExclusive(&lock);
    instance->next = instances;
    instances = instance;
    ReleaseSRWLockExclusive(&lock);
    return answer;
}

static void VKAPI hook_destroy_instance(VkInstance handle, const void *allocator) {
    if (!handle) return;
    void *key = key_of(handle);
    Instance *gone = NULL;
    AcquireSRWLockExclusive(&lock);
    for (Instance **at = &instances; *at; at = &(*at)->next) if ((*at)->key == key) { gone = *at; *at = gone->next; break; }
    ReleaseSRWLockExclusive(&lock);
    if (gone) { gone->destroy(handle, allocator); freed(gone); }
}

static VkResult VKAPI hook_create_device(VkPhysicalDevice card, const VkBase *how, const void *allocator, VkDevice *made) {
    Instance *instance = instance_of(card);
    VkLayerDeviceCreateInfo *link = NULL;
    PFN_vkSetDeviceLoaderData adopt = NULL;
    for (const VkBase *next = how->pNext; next; next = next->pNext) {
        if (next->sType != VK_STRUCTURE_TYPE_LOADER_DEVICE_CREATE_INFO) continue;
        VkLayerDeviceCreateInfo *info = (VkLayerDeviceCreateInfo *)next;
        if (info->function == VK_LAYER_LINK_INFO && !link) link = info;
        if (info->function == VK_LOADER_DATA_CALLBACK && !adopt) adopt = info->u.pfnSetDeviceLoaderData;
    }
    if (!instance || !link || !link->u.pLayerInfo) return VK_ERROR_INITIALIZATION_FAILED;
    PFN_vkGetInstanceProcAddr get_from_instance = link->u.pLayerInfo->pfnNextGetInstanceProcAddr;
    PFN_vkGetDeviceProcAddr get = link->u.pLayerInfo->pfnNextGetDeviceProcAddr;
    PFN_vkCreateDevice create = (PFN_vkCreateDevice)get_from_instance(instance->handle, "vkCreateDevice");
    if (!create) return VK_ERROR_INITIALIZATION_FAILED;
    Device *device = (Device *)zeroed(sizeof(Device));
    if (!device) return VK_ERROR_OUT_OF_HOST_MEMORY;
    VkLayerDeviceLink *here = link->u.pLayerInfo;
    link->u.pLayerInfo = here->pNext;
    VkResult answer = create(card, how, allocator, made);
    if (answer != VK_SUCCESS) { link->u.pLayerInfo = here; freed(device); return answer; }
    VkDevice handle = *made;
    device->key = key_of(handle);
    device->handle = handle;
    device->card = card;
    device->instance = instance;
    device->get = get;
    device->adopt = adopt;
#define FIND(field, type) device->field = (PFN_##type)get(handle, #type)
    FIND(destroy, vkDestroyDevice);
    FIND(queue, vkGetDeviceQueue);
    FIND(queue2, vkGetDeviceQueue2);
    FIND(create_chain, vkCreateSwapchainKHR);
    FIND(destroy_chain, vkDestroySwapchainKHR);
    FIND(images, vkGetSwapchainImagesKHR);
    FIND(present, vkQueuePresentKHR);
    FIND(submit, vkQueueSubmit);
    FIND(create_fence, vkCreateFence);
    FIND(destroy_fence, vkDestroyFence);
    FIND(reset_fences, vkResetFences);
    FIND(wait_fences, vkWaitForFences);
    FIND(create_semaphore, vkCreateSemaphore);
    FIND(destroy_semaphore, vkDestroySemaphore);
    FIND(create_buffer, vkCreateBuffer);
    FIND(destroy_buffer, vkDestroyBuffer);
    FIND(buffer_needs, vkGetBufferMemoryRequirements);
    FIND(allocate, vkAllocateMemory);
    FIND(release, vkFreeMemory);
    FIND(bind, vkBindBufferMemory);
    FIND(map, vkMapMemory);
    FIND(create_pool, vkCreateCommandPool);
    FIND(destroy_pool, vkDestroyCommandPool);
    FIND(allocate_commands, vkAllocateCommandBuffers);
    FIND(begin, vkBeginCommandBuffer);
    FIND(end, vkEndCommandBuffer);
    FIND(barrier, vkCmdPipelineBarrier);
    FIND(copy, vkCmdCopyBufferToImage);
#undef FIND
    device->can_draw = instance->families && instance->memory && device->images && device->present && device->create_chain && device->destroy_chain
        && device->submit && device->create_fence && device->destroy_fence && device->reset_fences && device->wait_fences && device->create_semaphore
        && device->destroy_semaphore && device->create_buffer && device->destroy_buffer && device->buffer_needs && device->allocate && device->release
        && device->bind && device->map && device->create_pool && device->destroy_pool && device->allocate_commands && device->begin && device->end
        && device->barrier && device->copy;
    AcquireSRWLockExclusive(&lock);
    device->next = devices;
    devices = device;
    ReleaseSRWLockExclusive(&lock);
    // Not at the instance: Eden first starts a copy of itself that makes one and leaves, to try Vulkan.
    InterlockedCompareExchange(&block->state, STATE_IN_PLACE, STATE_NONE);
    return answer;
}

static void VKAPI hook_destroy_device(VkDevice handle, const void *allocator) {
    if (!handle) return;
    void *key = key_of(handle);
    Device *gone = NULL;
    AcquireSRWLockExclusive(&lock);
    for (Device **at = &devices; *at; at = &(*at)->next) if ((*at)->key == key) { gone = *at; *at = gone->next; break; }
    ReleaseSRWLockExclusive(&lock);
    if (!gone) return;
    while (gone->chains) {
        Chain *chain = gone->chains;
        gone->chains = chain->next;
        if (copies_over(gone, chain)) drop_frames(gone, chain);
        freed(chain);
    }
    gone->destroy(handle, allocator);
    freed(gone);
}

// ---- The loader's questions.

typedef struct { const char *name; PFN_vkVoidFunction hook; } Named;
static const Named of_device[] = {
    { "vkGetDeviceProcAddr", (PFN_vkVoidFunction)get_device }, { "vkDestroyDevice", (PFN_vkVoidFunction)hook_destroy_device },
    { "vkGetDeviceQueue", (PFN_vkVoidFunction)hook_queue }, { "vkGetDeviceQueue2", (PFN_vkVoidFunction)hook_queue2 },
    { "vkCreateSwapchainKHR", (PFN_vkVoidFunction)hook_create_chain }, { "vkDestroySwapchainKHR", (PFN_vkVoidFunction)hook_destroy_chain },
    { "vkQueuePresentKHR", (PFN_vkVoidFunction)hook_present },
};

static PFN_vkVoidFunction ours(const char *name) {
    for (size_t i = 0; i < sizeof(of_device) / sizeof(of_device[0]); i++) if (!strcmp(of_device[i].name, name)) return of_device[i].hook;
    return NULL;
}

static PFN_vkVoidFunction VKAPI get_device(VkDevice handle, const char *name) {
    Device *device = handle ? device_of(handle) : NULL;
    if (!device) return NULL;
    PFN_vkVoidFunction next = device->get(handle, name), hook = ours(name);
    // What the driver does not have, this library does not promise.
    return next && hook ? hook : next;
}

static PFN_vkVoidFunction VKAPI get_instance(VkInstance handle, const char *name) {
    if (!strcmp(name, "vkGetInstanceProcAddr")) return (PFN_vkVoidFunction)get_instance;
    if (!strcmp(name, "vkCreateInstance")) return (PFN_vkVoidFunction)hook_create_instance;
    // Asked for without an instance too: RivaTuner and every layer written after the same old example do, and call
    // whatever comes back. The Vulkan loader answers them for the same reason (its issue 1181).
    if (!strcmp(name, "vkCreateDevice")) return (PFN_vkVoidFunction)hook_create_device;
    Instance *instance = handle ? instance_of(handle) : NULL;
    if (!instance) return NULL;
    if (!strcmp(name, "vkDestroyInstance")) return (PFN_vkVoidFunction)hook_destroy_instance;
    PFN_vkVoidFunction next = instance->get(handle, name), hook = ours(name);
    return next && hook ? hook : next;
}

/// Only in the program Aster started: what that program starts in turn inherits the environment too.
static int expected_program(void) {
    wchar_t wanted[MAX_PATH], path[MAX_PATH];
    DWORD length = GetEnvironmentVariableW(L"ASTER_IN_GAME_PROGRAM", wanted, MAX_PATH);
    if (!length || length >= MAX_PATH) return 0;
    length = GetModuleFileNameW(NULL, path, MAX_PATH);
    if (!length || length >= MAX_PATH) return 0;
    const wchar_t *name = wcsrchr(path, L'\\');
    return !_wcsicmp(name ? name + 1 : path, wanted);
}

/// The first thing the Vulkan loader asks. Refused, it goes on without this library.
EXPORT VkResult VKAPI vkNegotiateLoaderLayerInterfaceVersion(VkNegotiateLayerInterface *meeting) {
    if (!meeting || meeting->sType != LAYER_NEGOTIATE_INTERFACE_STRUCT || meeting->loaderLayerInterfaceVersion < 2) return VK_ERROR_INITIALIZATION_FAILED;
    if (!block) {
        wchar_t name[96];
        DWORD length = GetEnvironmentVariableW(L"ASTER_IN_GAME", name, 96);
        if (!length || length >= 96 || !expected_program()) return VK_ERROR_INITIALIZATION_FAILED;
        block = block_open(name);
        if (!block) return VK_ERROR_INITIALIZATION_FAILED;
        library_stays();
    }
    meeting->loaderLayerInterfaceVersion = 2;
    meeting->pfnGetInstanceProcAddr = get_instance;
    meeting->pfnGetDeviceProcAddr = get_device;
    meeting->pfnGetPhysicalDeviceProcAddr = NULL;
    return VK_SUCCESS;
}
